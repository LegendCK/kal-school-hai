#!/usr/bin/env bash
# PRE-07: monthly cost budget with email alerts (INFRASTRUCTURE 11.1). OWNER-RUN ONLY, with explicit approval.
#
# NOT run in M2-local, in CI or by any test or agent. It contacts the live AWS account and CREATES one AWS Budgets
# budget on the whole account's cost (no tag filter, so nothing is missed; alerts at 50% and 80% of actual spend and 100% of forecast). A budget only warns; it does not stop spend.
# Check current AWS Budgets pricing before running (budgets without actions have been documented as free; this
# script creates no budget actions). If a budget with the same name exists, it is reported and left unchanged.
#
# Usage (the owner types this deliberately):
#   KSH_LIVE_AWS_CONFIRM=create-budget scripts/create-budget.sh --profile <profile> --stage dev|prod --email <address> [--amount <USD>]
# Defaults: 10 USD for dev, 25 USD for prod. Clean-up (owner): aws budgets delete-budget --account-id <acct> --budget-name ksh-<stage>-monthly
set -euo pipefail

# ---- Guards: refuse before any AWS call ------------------------------------------------------------------------
if [[ "${KSH_LIVE_AWS_CONFIRM:-}" != "create-budget" ]]; then
  echo "REFUSED: this script creates a budget in the live AWS account. Set KSH_LIVE_AWS_CONFIRM=create-budget to confirm (owner only)." >&2
  exit 2
fi
if [[ -n "${CI:-}" || -n "${VITEST:-}" ]]; then
  echo "REFUSED: not run in CI or tests." >&2
  exit 2
fi

PROFILE="" STAGE="" EMAIL="" AMOUNT=""
while [[ $# -gt 0 ]]; do
  case "$1" in
    --profile) PROFILE="${2:-}"; shift 2 ;;
    --stage) STAGE="${2:-}"; shift 2 ;;
    --email) EMAIL="${2:-}"; shift 2 ;;
    --amount) AMOUNT="${2:-}"; shift 2 ;;
    *) echo "unknown argument: $1" >&2; exit 2 ;;
  esac
done
[[ -n "$PROFILE" ]] || { echo "REFUSED: --profile is required (no default profile is used)." >&2; exit 2; }
[[ "$STAGE" == "dev" || "$STAGE" == "prod" ]] || { echo "--stage must be dev or prod" >&2; exit 2; }
[[ "$EMAIL" =~ ^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$ ]] || { echo "--email must be an email address" >&2; exit 2; }
[[ -n "$AMOUNT" ]] || AMOUNT=$([[ "$STAGE" == "prod" ]] && echo 25 || echo 10)
[[ "$AMOUNT" =~ ^[0-9]+$ && "$AMOUNT" -ge 1 && "$AMOUNT" -le 100 ]] || { echo "--amount must be a whole number of USD between 1 and 100" >&2; exit 2; }

REGION="ap-south-1"
aws_ro() { aws --profile "$PROFILE" --region "$REGION" --no-cli-pager --output text "$@"; }
aws_rw() { aws --profile "$PROFILE" --region "$REGION" --no-cli-pager --output text "$@"; }

NAME="ksh-${STAGE}-monthly"
ACCOUNT=$(aws_ro sts get-caller-identity --query Account)

if aws_ro budgets describe-budget --account-id "$ACCOUNT" --budget-name "$NAME" --query 'Budget.BudgetName' >/dev/null 2>&1; then
  echo "Budget $NAME already exists; left unchanged."
  exit 0
fi

WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
cat >"$WORK/budget.json" <<JSON
{
  "BudgetName": "$NAME",
  "BudgetLimit": { "Amount": "$AMOUNT", "Unit": "USD" },
  "TimeUnit": "MONTHLY",
  "BudgetType": "COST"
}
JSON
cat >"$WORK/notifications.json" <<JSON
[
  { "Notification": { "NotificationType": "ACTUAL", "ComparisonOperator": "GREATER_THAN", "Threshold": 50, "ThresholdType": "PERCENTAGE" },
    "Subscribers": [{ "SubscriptionType": "EMAIL", "Address": "$EMAIL" }] },
  { "Notification": { "NotificationType": "ACTUAL", "ComparisonOperator": "GREATER_THAN", "Threshold": 80, "ThresholdType": "PERCENTAGE" },
    "Subscribers": [{ "SubscriptionType": "EMAIL", "Address": "$EMAIL" }] },
  { "Notification": { "NotificationType": "FORECASTED", "ComparisonOperator": "GREATER_THAN", "Threshold": 100, "ThresholdType": "PERCENTAGE" },
    "Subscribers": [{ "SubscriptionType": "EMAIL", "Address": "$EMAIL" }] }
]
JSON

aws_rw budgets create-budget --account-id "$ACCOUNT" --budget "file://$WORK/budget.json" \
  --notifications-with-subscribers "file://$WORK/notifications.json"
echo "Created budget $NAME: $AMOUNT USD per month, alerts to $EMAIL at 50% and 80% actual and 100% forecast."
