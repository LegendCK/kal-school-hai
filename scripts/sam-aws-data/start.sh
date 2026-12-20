#!/usr/bin/env bash
# Mode B start: the dedicated role's temporary credentials (1 hour) -> `sam build` -> SAM's local Lambda endpoint
# (127.0.0.1:3001, the process function) -> SAM's local API (127.0.0.1:3000, the public API function) -> the web
# app (127.0.0.1:5173). Each step is checked before the next; any failure stops everything started so far.
# Lambda containers reach the local Lambda endpoint as host.docker.internal:3001 (inside a container, localhost is
# the container itself). Nothing is deployed; Lambda never runs in AWS.
#
# Usage: npm run aws:start      (keeps running; open http://127.0.0.1:5173; Ctrl+C or npm run aws:stop stops it)
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"
find_tools
load_state
mkdir -p "$STATE/logs"
[[ -f "$STATE/pids" ]] && die "Mode B already seems to be running (npm run aws:stop first)"
for p in $API_PORT $LAMBDA_PORT $WEB_PORT; do
  curl -s -o /dev/null --max-time 1 "http://127.0.0.1:$p/" && die "port $p is in use; stop whatever uses it (or npm run aws:stop)"
done

say "Credentials: role $ROLE_NAME (temporary, kept in memory only)"
assume_app_role
echo "ok: account $(mask "$KSH_ACCOUNT_ID"), Region $REGION, role $ROLE_NAME; valid for up to 1 hour (restart after that)"

# Run the functions with the Docker host's architecture. The template default (arm64) is for AWS; an arm64
# container on an x86_64 host runs under QEMU emulation, where Tesseract's WASM failed to decode PNGs
# ("libpng error: bad adaptive filter value") and every OCR read came back unreadable.
case "$(docker info --format '{{.Architecture}}' 2>/dev/null)" in
  aarch64|arm64) LOCAL_ARCH=arm64 ;;
  *) LOCAL_ARCH=x86_64 ;;
esac
ARCH=(--parameter-overrides "LambdaArchitecture=$LOCAL_ARCH")

# SAM runs with --skip-pull-image (predictable starts); on a first run the Lambda base image is fetched once from the
# public image gallery (no AWS account call). nodejs26.x is the template's LambdaRuntime default.
IMG="public.ecr.aws/lambda/nodejs:26-rapid-$LOCAL_ARCH"
if ! docker image inspect "$IMG" >/dev/null 2>&1; then
  say "First run: fetching the Lambda base image $IMG (once, about 700 MB)"
  docker pull "$IMG" > "$STATE/logs/pull.log" 2>&1 || die "could not fetch $IMG (see .ksh-localdev/logs/pull.log)"
  echo "ok"
fi

say "sam build (local architecture $LOCAL_ARCH)"
(cd "$ROOT" && sam build "${ARCH[@]}" > "$STATE/logs/build.log" 2>&1) || die "sam build failed (see .ksh-localdev/logs/build.log)"
echo "ok"

winpid() { cat "/proc/$1/winpid" 2>/dev/null || echo "$1"; }
start_bg() { # name log command...
  local name="$1" log="$2"; shift 2
  (cd "$ROOT" && exec "$@") > "$log" 2>&1 &
  echo "$name $(winpid $!)" >> "$STATE/pids"
}
fail() { "$(dirname "${BASH_SOURCE[0]}")/stop.sh" >/dev/null 2>&1 || true; die "$1"; }
COMMON=("${ARCH[@]}" --env-vars "$(win "$STATE/env.sam-aws-data.json")" --region "$REGION" --skip-pull-image --warm-containers LAZY)

say "SAM local Lambda endpoint (process function) on 127.0.0.1:$LAMBDA_PORT"
start_bg lambda "$STATE/logs/lambda.log" sam local start-lambda --port "$LAMBDA_PORT" "${COMMON[@]}"
wait_http "http://127.0.0.1:$LAMBDA_PORT/" 90 || fail "the local Lambda endpoint did not start (see .ksh-localdev/logs/lambda.log)"
echo "lambda-listener $(pid_on_port "$LAMBDA_PORT")" >> "$STATE/pids"
# Container-to-host check: a container must reach it as host.docker.internal.
# SAM answers GET / with 404, which proves the connection; a refused or timed-out connection says so instead.
PROBE="$(docker run --rm public.ecr.aws/docker/library/busybox:latest wget -O /dev/null -T 5 "http://host.docker.internal:$LAMBDA_PORT/" 2>&1 || true)"
[[ "$PROBE" == *"Connecting to host.docker.internal"* && ( "$PROBE" == *"404"* || "$PROBE" == *"saving to"* ) ]] \
  || fail "containers cannot reach the local Lambda endpoint at host.docker.internal:$LAMBDA_PORT ($PROBE)"
echo "ok (reachable from containers as host.docker.internal:$LAMBDA_PORT)"

say "SAM local API (public API function) on 127.0.0.1:$API_PORT"
start_bg api "$STATE/logs/api.log" sam local start-api --port "$API_PORT" "${COMMON[@]}"
wait_http "http://127.0.0.1:$API_PORT/v1/health" 120 || fail "the local API did not start (see .ksh-localdev/logs/api.log)"
echo "api-listener $(pid_on_port "$API_PORT")" >> "$STATE/pids"
# The first request builds the runtime: identity check, local Lambda endpoint probe, SSM reads.
HEALTH="$(curl -s --max-time 120 "http://127.0.0.1:$API_PORT/v1/health")"
printf '%s' "$HEALTH" | grep -q '"adapters":"sam-aws-data"' || fail "the API is not in Mode B: $HEALTH"
READY="$(curl -s --max-time 60 "http://127.0.0.1:$API_PORT/v1/ready")"
printf '%s' "$READY" | grep -q '"status":"ready"' || fail "the API is not ready (S3, DynamoDB, SSM): $READY"
echo "ok: Mode B, ready"

say "Web app on http://127.0.0.1:$WEB_PORT"
KSH_API_TARGET="http://127.0.0.1:$API_PORT" start_bg web "$STATE/logs/web.log" npm run dev:web
# Wait for this run's own Vite to say it is ready: another process answering on the port is not enough.
for _ in $(seq 1 60); do
  grep -q "error when starting dev server" "$STATE/logs/web.log" 2>/dev/null && fail "the web app did not start (see .ksh-localdev/logs/web.log)"
  grep -q "ready in" "$STATE/logs/web.log" 2>/dev/null && break
  sleep 1
done
grep -q "ready in" "$STATE/logs/web.log" 2>/dev/null || fail "the web app did not start (see .ksh-localdev/logs/web.log)"
wait_http "http://127.0.0.1:$WEB_PORT/" 30 || fail "the web app did not start (see .ksh-localdev/logs/web.log)"
echo "web-listener $(pid_on_port "$WEB_PORT")" >> "$STATE/pids"

say "Running. Open http://127.0.0.1:$WEB_PORT   (status: npm run aws:status; stop: Ctrl+C here, or npm run aws:stop)"
# Stay in the foreground: Ctrl+C (or closing the terminal) stops everything started above.
trap '"$(dirname "${BASH_SOURCE[0]}")/stop.sh"; exit 0' INT TERM HUP
wait
