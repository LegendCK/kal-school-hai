#!/usr/bin/env bash
# Local Lambda invocation with SAM and Docker: no AWS credentials, no AWS request, no deployment.
#
# What it proves: each function's bundle and the OCR layer load on the nodejs26.x image, and start-up fails closed.
# Inside SAM's emulator (AWS_SAM_LOCAL=true) the app refuses AWS adapters before any client exists, so every
# invoke ends with a refusal instead of a request. Request behaviour is covered by the in-process tests.
#
# Safety:
# - AWS credential, profile and config variables are removed and the CLI config files point at nothing.
# - --skip-pull-image: Docker uses the images already on this machine and never contacts the image registry.
#   Pull the images once, deliberately, if they are missing (see the M2 runbook).
# - SAM telemetry is off. No deploy, sync or remote command appears here.
#
# Usage: scripts/m2/local-invoke.sh [FunctionLogicalId ...]   (default: all three; needs Docker running)
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT"

unset AWS_ACCESS_KEY_ID AWS_SECRET_ACCESS_KEY AWS_SESSION_TOKEN AWS_SECURITY_TOKEN AWS_PROFILE AWS_DEFAULT_PROFILE \
  AWS_REGION AWS_DEFAULT_REGION AWS_ROLE_ARN AWS_WEB_IDENTITY_TOKEN_FILE AWS_CONTAINER_CREDENTIALS_FULL_URI \
  AWS_CONTAINER_CREDENTIALS_RELATIVE_URI AWS_ENDPOINT_URL KSH_ALLOW_LIVE_AWS
export AWS_CONFIG_FILE="$ROOT/.aws-sam/no-aws-config" AWS_SHARED_CREDENTIALS_FILE="$ROOT/.aws-sam/no-aws-credentials"
export AWS_EC2_METADATA_DISABLED=true SAM_CLI_TELEMETRY=0
# SAM's esbuild builder uses the repo's pinned esbuild (root devDependency).
export PATH="$ROOT/node_modules/.bin:$PATH"

ENV_FILE="env.local.json"
[[ -f "$ENV_FILE" ]] || ENV_FILE="env.local.example.json"

FUNCTIONS=("$@")
[[ ${#FUNCTIONS[@]} -gt 0 ]] || FUNCTIONS=(PublicApiFunction AdminApiFunction ProcessFunction)

sam build
for fn in "${FUNCTIONS[@]}"; do
  case "$fn" in
    PublicApiFunction) event=events/health.json ;;
    AdminApiFunction) event=events/admin-health.json ;;
    ProcessFunction) event=events/process.json ;;
    *) echo "unknown function $fn" >&2; exit 2 ;;
  esac
  echo "== $fn ($event)"
  sam local invoke "$fn" --event "$event" --env-vars "$ENV_FILE" --skip-pull-image
done
