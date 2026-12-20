#!/usr/bin/env bash
# Mode B integration check (needs npm run aws:start running): real S3, DynamoDB and SSM through the app's adapters
# with the dedicated role's temporary credentials, and three checks through the running app. Bounded; cleans up.
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"
find_tools
load_state
curl -s --max-time 5 "http://127.0.0.1:$API_PORT/v1/health" | grep -q '"adapters":"sam-aws-data"' || die "Mode B is not running (npm run aws:start)"
assume_app_role
cd "$ROOT" && npx tsx scripts/sam-aws-data/check.ts "$(win "$STATE/env.sam-aws-data.json")"
