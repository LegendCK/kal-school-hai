#!/usr/bin/env bash
# Mode B demo reset: puts the localdev data back to the state right after setup, so every demo starts the same way.
#   deletes: every record in ksh-localdev-verifications (checks, idempotency keys, upload tickets), the hourly and
#            daily counters (RL#, CAP#) in ksh-localdev-ops, and the uploads/ and ocr/ objects in the bucket;
#   keeps:   the saved orders, the index metadata and the audit records, the orders/ and ready/ objects, the role,
#            the tables, the bucket and the parameters (nothing is created or removed apart from those records);
#   restores the runtime flags to their setup values, then re-publishes the saved and SYNTHETIC demo orders
#   (idempotent: unchanged orders plan zero writes).
# Runs with the developer's own sign-in (like setup), never with the app role. Refuses while Mode B is running.
#
# Usage: npm run aws:reset        (sign in first with `aws login`)
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"
find_tools
load_state

for p in $API_PORT $LAMBDA_PORT $WEB_PORT; do
  curl -s -o /dev/null --max-time 1 "http://127.0.0.1:$p/" && die "Mode B is running (port $p). Stop it first: npm run aws:stop"
done

say "Developer sign-in (profile $DEV_PROFILE)"
export AWS_PROFILE="$DEV_PROFILE" AWS_REGION="$REGION"
ARN="$(aws sts get-caller-identity --query Arn --output text 2>/dev/null)" || die "not signed in. Run: aws login   (then re-run npm run aws:reset)"
ACCOUNT="$(aws sts get-caller-identity --query Account --output text)"
[[ "$ARN" == *":assumed-role/$ROLE_NAME/"* ]] && die "signed in as $ROLE_NAME itself; use your own sign-in for the reset"
[[ "$ACCOUNT" == "$KSH_ACCOUNT_ID" ]] || die "this checkout was set up for account $(mask "$KSH_ACCOUNT_ID"), but you are signed in to $(mask "$ACCOUNT")"
echo "account $(mask "$ACCOUNT"), Region $REGION"

say "Demo data reset (localdev records only)"
(cd "$ROOT" && KSH_ALLOW_LIVE_AWS=1 npx tsx scripts/sam-aws-data/reset.ts "$KSH_ACCOUNT_ID" "$REGION") || die "reset failed"

say "Saved orders and SYNTHETIC demo orders -> ksh-localdev-orders"
(cd "$ROOT" && KSH_ALLOW_LIVE_AWS=1 TABLE_ORDERS=ksh-localdev-orders TABLE_OPS=ksh-localdev-ops BUCKET_CORPUS="$BUCKET" \
  npx tsx scripts/corpus-publish.ts --stage dev --include-demo --apply --actor ksh-localdev-reset)

say "Reset complete. Start the app with: npm run aws:start"
