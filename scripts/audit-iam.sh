#!/usr/bin/env bash
# CS-04 live IAM audit for a DEPLOYED stack. OWNER-RUN ONLY, after an owner-approved deployment.
#
# NOT run in M2-local, in CI or by any test or agent. It contacts the live AWS account (IAM, CloudFormation),
# using only read-only calls that are free of charge (describe-stack-resource, list/get-role-policy,
# list-attached-role-policies, simulate-principal-policy). It creates, changes and deletes nothing.
#
# Usage (the owner types this deliberately):
#   KSH_LIVE_AWS_CONFIRM=audit-iam scripts/audit-iam.sh --profile <profile> --stack <stack-name> [--stage dev|prod]
#
# The Region is fixed to the project Region, ap-south-1. Output: one PASS/FAIL line per check; exit 1 on any FAIL.
set -euo pipefail

# ---- Guards: refuse before any AWS call ------------------------------------------------------------------------
if [[ "${KSH_LIVE_AWS_CONFIRM:-}" != "audit-iam" ]]; then
  echo "REFUSED: this script contacts the live AWS account. Set KSH_LIVE_AWS_CONFIRM=audit-iam to confirm (owner only)." >&2
  exit 2
fi
if [[ -n "${CI:-}" || -n "${VITEST:-}" ]]; then
  echo "REFUSED: not run in CI or tests." >&2
  exit 2
fi

PROFILE="" STACK="" STAGE="dev"
while [[ $# -gt 0 ]]; do
  case "$1" in
    --profile) PROFILE="${2:-}"; shift 2 ;;
    --stack) STACK="${2:-}"; shift 2 ;;
    --stage) STAGE="${2:-}"; shift 2 ;;
    *) echo "unknown argument: $1" >&2; exit 2 ;;
  esac
done
if [[ -z "$PROFILE" || -z "$STACK" ]]; then
  echo "REFUSED: --profile and --stack are required (no default profile is used)." >&2
  exit 2
fi
[[ "$STAGE" == "dev" || "$STAGE" == "prod" ]] || { echo "--stage must be dev or prod" >&2; exit 2; }

REGION="ap-south-1"
aws_ro() { aws --profile "$PROFILE" --region "$REGION" --no-cli-pager --output text "$@"; }

FAILS=0
pass() { echo "PASS  $*"; }
fail() { echo "FAIL  $*"; FAILS=$((FAILS + 1)); }

role_arn() {
  local name
  name=$(aws_ro cloudformation describe-stack-resource --stack-name "$STACK" --logical-resource-id "$1" \
    --query 'StackResourceDetail.PhysicalResourceId')
  aws_ro iam get-role --role-name "$name" --query 'Role.Arn'
}

# decision <role-arn> <action> <resource-arn> -> allowed | implicitDeny | explicitDeny
decision() {
  aws_ro iam simulate-principal-policy --policy-source-arn "$1" --action-names "$2" --resource-arns "$3" \
    --query 'EvaluationResults[0].EvalDecision'
}

expect_decision() { # <label> <role-arn> <action> <resource-arn> <allowed|denied>
  local got
  got=$(decision "$2" "$3" "$4")
  if [[ "$5" == "allowed" && "$got" == "allowed" ]] || [[ "$5" == "denied" && "$got" != "allowed" ]]; then
    pass "$1 ($3 -> $got)"
  else
    fail "$1 ($3 -> $got, expected $5)"
  fi
}

ACCOUNT=$(aws_ro sts get-caller-identity --query Account)
DATA="arn:aws:s3:::ksh-${STAGE}-data-${ACCOUNT}-${REGION}"
CORPUS="arn:aws:s3:::ksh-${STAGE}-corpus-${ACCOUNT}-${REGION}"
TABLE="arn:aws:dynamodb:${REGION}:${ACCOUNT}:table"
SECRET="arn:aws:ssm:${REGION}:${ACCOUNT}:parameter/ksh/${STAGE}/ip-hash-secret"
FLAGS="arn:aws:ssm:${REGION}:${ACCOUNT}:parameter/ksh/${STAGE}/flags"

PUBLIC=$(role_arn PublicApiFunctionRole)
ADMIN=$(role_arn AdminApiFunctionRole)
PROCESS=$(role_arn ProcessFunctionRole)

# Only the SAM basic-execution managed policy may be attached; everything else is inline and reviewed in git.
for r in "$PUBLIC" "$ADMIN" "$PROCESS"; do
  attached=$(aws_ro iam list-attached-role-policies --role-name "${r##*/}" --query 'AttachedPolicies[].PolicyName')
  if [[ "$attached" == "AWSLambdaBasicExecutionRole" ]]; then pass "${r##*/}: only AWSLambdaBasicExecutionRole attached"; else fail "${r##*/}: attached [$attached]"; fi
done

# Public
expect_decision "Public reads orders" "$PUBLIC" dynamodb:Query "${TABLE}/ksh-${STAGE}-orders/index/gsi1" allowed
expect_decision "Public cannot write orders" "$PUBLIC" dynamodb:PutItem "${TABLE}/ksh-${STAGE}-orders" denied
expect_decision "Public cannot scan verifications" "$PUBLIC" dynamodb:Scan "${TABLE}/ksh-${STAGE}-verifications" denied
expect_decision "Public signs uploads" "$PUBLIC" s3:PutObject "${DATA}/uploads/x/original" allowed
expect_decision "Public cannot write corpus" "$PUBLIC" s3:PutObject "${CORPUS}/orders/x" denied
expect_decision "Public reads flags" "$PUBLIC" ssm:GetParameter "$FLAGS" allowed
expect_decision "Public: no Textract" "$PUBLIC" textract:DetectDocumentText "*" denied
expect_decision "Public: no Bedrock" "$PUBLIC" bedrock:InvokeModel "*" denied

# Admin: secret only
expect_decision "Admin reads secret" "$ADMIN" ssm:GetParameter "$SECRET" allowed
expect_decision "Admin cannot read flags" "$ADMIN" ssm:GetParameter "$FLAGS" denied
expect_decision "Admin cannot read orders" "$ADMIN" dynamodb:GetItem "${TABLE}/ksh-${STAGE}-orders" denied
expect_decision "Admin cannot read data" "$ADMIN" s3:GetObject "${DATA}/uploads/x/original" denied

# Process
expect_decision "Process reads uploads" "$PROCESS" s3:GetObject "${DATA}/uploads/x/original" allowed
expect_decision "Process writes OCR" "$PROCESS" s3:PutObject "${DATA}/ocr/x.json" allowed
expect_decision "Process cannot delete uploads" "$PROCESS" s3:DeleteObject "${DATA}/uploads/x/original" denied
expect_decision "Process cannot read corpus" "$PROCESS" s3:GetObject "${CORPUS}/orders/x" denied
expect_decision "Process cannot delete verifications" "$PROCESS" dynamodb:DeleteItem "${TABLE}/ksh-${STAGE}-verifications" denied
expect_decision "Process: no Textract (EnableTextract=false)" "$PROCESS" textract:DetectDocumentText "*" denied
expect_decision "Process: no Bedrock (EnableBedrock=false)" "$PROCESS" bedrock:InvokeModel "*" denied

echo
if [[ $FAILS -eq 0 ]]; then echo "IAM audit: all checks passed"; else echo "IAM audit: $FAILS check(s) failed"; exit 1; fi
