#!/usr/bin/env bash
# Mode B start: the dedicated role's temporary credentials (1 hour) -> `sam build` -> SAM's local Lambda endpoint
# (127.0.0.1:3001, the process function) -> SAM's local API (127.0.0.1:3000, the public API function) -> the web
# app (127.0.0.1:5173). Each step is checked before the next; any failure stops everything started so far.
# Lambda containers reach the local Lambda endpoint as host.docker.internal:3001 (inside a container, localhost is
# the container itself). Nothing is deployed; Lambda never runs in AWS.
#
# Usage: npm run aws:start      (then open http://127.0.0.1:5173; stop with npm run aws:stop)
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

say "sam build"
(cd "$ROOT" && sam build > "$STATE/logs/build.log" 2>&1) || die "sam build failed (see .ksh-localdev/logs/build.log)"
echo "ok"

winpid() { cat "/proc/$1/winpid" 2>/dev/null || echo "$1"; }
start_bg() { # name log command...
  local name="$1" log="$2"; shift 2
  (cd "$ROOT" && exec "$@") > "$log" 2>&1 &
  echo "$name $(winpid $!)" >> "$STATE/pids"
}
fail() { "$(dirname "${BASH_SOURCE[0]}")/stop.sh" >/dev/null 2>&1 || true; die "$1"; }
COMMON=(--env-vars "$STATE/env.sam-aws-data.json" --region "$REGION" --skip-pull-image --warm-containers LAZY)

say "SAM local Lambda endpoint (process function) on 127.0.0.1:$LAMBDA_PORT"
start_bg lambda "$STATE/logs/lambda.log" sam local start-lambda --port "$LAMBDA_PORT" "${COMMON[@]}"
wait_http "http://127.0.0.1:$LAMBDA_PORT/" 90 || fail "the local Lambda endpoint did not start (see .ksh-localdev/logs/lambda.log)"
# Container-to-host check: a container must reach it as host.docker.internal.
docker run --rm public.ecr.aws/docker/library/busybox:latest wget -q -O /dev/null -T 5 "http://host.docker.internal:$LAMBDA_PORT/" 2>&1 | grep -q "404\|^$" \
  || fail "containers cannot reach the local Lambda endpoint at host.docker.internal:$LAMBDA_PORT"
echo "ok (reachable from containers as host.docker.internal:$LAMBDA_PORT)"

say "SAM local API (public API function) on 127.0.0.1:$API_PORT"
start_bg api "$STATE/logs/api.log" sam local start-api --port "$API_PORT" "${COMMON[@]}"
wait_http "http://127.0.0.1:$API_PORT/v1/health" 120 || fail "the local API did not start (see .ksh-localdev/logs/api.log)"
# The first request builds the runtime: identity check, local Lambda endpoint probe, SSM reads.
HEALTH="$(curl -s --max-time 120 "http://127.0.0.1:$API_PORT/v1/health")"
printf '%s' "$HEALTH" | grep -q '"adapters":"sam-aws-data"' || fail "the API is not in Mode B: $HEALTH"
READY="$(curl -s --max-time 60 "http://127.0.0.1:$API_PORT/v1/ready")"
printf '%s' "$READY" | grep -q '"status":"ready"' || fail "the API is not ready (S3, DynamoDB, SSM): $READY"
echo "ok: Mode B, ready"

say "Web app on http://127.0.0.1:$WEB_PORT"
KSH_API_TARGET="http://127.0.0.1:$API_PORT" start_bg web "$STATE/logs/web.log" npm run dev:web
wait_http "http://127.0.0.1:$WEB_PORT/" 60 || fail "the web app did not start (see .ksh-localdev/logs/web.log)"

say "Running. Open http://127.0.0.1:$WEB_PORT   (status: npm run aws:status, stop: npm run aws:stop)"
