#!/usr/bin/env bash
# Publishes the built web app to the stack's WebBucket and refreshes CloudFront (INFRASTRUCTURE 8).
# OWNER-RUN ONLY, after an owner-approved stack deployment.
#
# NOT run in M2-local, in CI or by any test or agent. It contacts the live AWS account: it reads the stack outputs,
# UPLOADS the files of apps/web/dist to the web bucket (S3 PUT requests and storage) and creates one CloudFront
# invalidation of '/*' (counts as one invalidation path). Old hashed assets are kept so open tabs keep working.
# The app needs no runtime config file: it always calls the same-origin /v1, which CloudFront routes to the API.
#
# Usage (the owner types this deliberately):
#   KSH_LIVE_AWS_CONFIRM=deploy-web scripts/deploy-web.sh --profile <profile> --stack <stack-name>
# Clean-up (owner): emptying the web bucket is part of deleting the stack (see the M2 runbook).
set -euo pipefail

# ---- Guards: refuse before any AWS call ------------------------------------------------------------------------
if [[ "${KSH_LIVE_AWS_CONFIRM:-}" != "deploy-web" ]]; then
  echo "REFUSED: this script uploads to the live AWS account. Set KSH_LIVE_AWS_CONFIRM=deploy-web to confirm (owner only)." >&2
  exit 2
fi
if [[ -n "${CI:-}" || -n "${VITEST:-}" ]]; then
  echo "REFUSED: not run in CI or tests." >&2
  exit 2
fi

PROFILE="" STACK=""
while [[ $# -gt 0 ]]; do
  case "$1" in
    --profile) PROFILE="${2:-}"; shift 2 ;;
    --stack) STACK="${2:-}"; shift 2 ;;
    *) echo "unknown argument: $1" >&2; exit 2 ;;
  esac
done
if [[ -z "$PROFILE" || -z "$STACK" ]]; then
  echo "REFUSED: --profile and --stack are required (no default profile is used)." >&2
  exit 2
fi

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DIST="$ROOT/apps/web/dist"

# Build and check locally first: a failed build or a bundle over budget never reaches S3.
(cd "$ROOT" && npm run -s build:web && npm run -s check:web-bundle)
[[ -f "$DIST/index.html" ]] || { echo "build produced no index.html" >&2; exit 1; }

REGION="ap-south-1"
aws_ro() { aws --profile "$PROFILE" --region "$REGION" --no-cli-pager --output text "$@"; }
aws_rw() { aws --profile "$PROFILE" --region "$REGION" --no-cli-pager --output text "$@"; }

output() {
  aws_ro cloudformation describe-stacks --stack-name "$STACK" --query "Stacks[0].Outputs[?OutputKey=='$1'].OutputValue"
}
BUCKET=$(output WebBucketName)
DIST_ID=$(output DistributionId)
DOMAIN=$(output DistributionDomain)
[[ -n "$BUCKET" && "$BUCKET" != "None" && -n "$DIST_ID" && "$DIST_ID" != "None" ]] || { echo "stack outputs WebBucketName/DistributionId not found" >&2; exit 1; }

# Hashed assets: cached for a year. Everything else (index.html, samples): revalidated on every load.
if [[ -d "$DIST/assets" ]]; then
  aws_rw s3 sync "$DIST/assets" "s3://$BUCKET/assets" --cache-control "public, max-age=31536000, immutable" --only-show-errors
fi
aws_rw s3 sync "$DIST" "s3://$BUCKET" --exclude "assets/*" --cache-control "no-cache" --delete --only-show-errors

aws_rw cloudfront create-invalidation --distribution-id "$DIST_ID" --paths '/*' --query 'Invalidation.Id'
echo "Web app published to s3://$BUCKET; site: https://$DOMAIN/"
