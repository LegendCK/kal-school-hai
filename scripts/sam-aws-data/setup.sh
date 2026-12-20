#!/usr/bin/env bash
# Mode B one-time setup (safe to re-run; every step skips what already exists):
#   1. checks the tools and the developer's sign-in (account, Region; refuses the app role itself);
#   2. creates ONLY the Mode B data resources in ap-south-1, with direct API calls (CloudFormation cannot act with an
#      `aws login` session here; see docs/M2_HYBRID_PLAN.md): one private S3 bucket, three on-demand DynamoDB tables,
#      the flags parameter, the SecureString IP-hash secret (AWS-managed aws/ssm key), and the role ksh-localdev-app
#      (least privilege: infra/local-data/app-role-policy.json; assumable only by the developer's role, 1 hour);
#   3. adds the profile `ksh-localdev` (role_arn + source_profile) to the developer's AWS config;
#   4. writes the git-ignored .ksh-localdev/ (config.env, env.sam-aws-data.json);
#   5. publishes the saved orders and the SYNTHETIC demo orders to the tables (corpus:publish, the developer's
#      session, as for any publish).
# It never creates Lambda functions, APIs, CDNs, networks or anything else, and never prints credentials or secrets.
#
# Usage: npm run aws:setup        (sign in first with `aws login`; KSH_DEVELOPER_PROFILE picks another profile)
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"
find_tools
mkdir -p "$STATE"

say "Developer sign-in (profile $DEV_PROFILE)"
export AWS_PROFILE="$DEV_PROFILE" AWS_REGION="$REGION"
ARN="$(aws sts get-caller-identity --query Arn --output text 2>/dev/null)" || die "not signed in. Run: aws login   (then re-run npm run aws:setup)"
ACCOUNT="$(aws sts get-caller-identity --query Account --output text)"
[[ "$ARN" == *":assumed-role/$ROLE_NAME/"* ]] && die "signed in as $ROLE_NAME itself; use your own sign-in for setup"
CFG_REGION="$(aws configure get region --profile "$DEV_PROFILE" 2>/dev/null || true)"
[[ -z "$CFG_REGION" || "$CFG_REGION" == "$REGION" ]] || die "profile $DEV_PROFILE uses Region $CFG_REGION; this project uses $REGION"
if [[ -f "$STATE/config.env" ]]; then
  # shellcheck disable=SC1091
  source "$STATE/config.env"
  [[ "$KSH_ACCOUNT_ID" == "$ACCOUNT" ]] || die "this checkout was set up for account $(mask "$KSH_ACCOUNT_ID"), but you are signed in to $(mask "$ACCOUNT")"
fi
# The developer's role ARN (with its path) for the trust policy.
if [[ "$ARN" =~ ^arn:aws:sts::[0-9]{12}:assumed-role/([^/]+)/ ]]; then
  DEV_ROLE_ARN="$(aws iam get-role --role-name "${BASH_REMATCH[1]}" --query Role.Arn --output text)"
else
  die "setup expects a role sign-in (aws login); got a non-role identity"
fi
echo "account $(mask "$ACCOUNT"), Region $REGION, developer role ${DEV_ROLE_ARN##*/}"
BUCKET="ksh-localdev-data-$ACCOUNT-$REGION"
TAGS_KV='Key=Project,Value=KalSchoolHai Key=Stage,Value=localdev'
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
win() { cygpath -m "$1" 2>/dev/null || printf '%s' "$1"; }

say "S3 bucket $BUCKET"
if aws s3api head-bucket --bucket "$BUCKET" 2>/dev/null; then echo "exists"; else
  aws s3api create-bucket --bucket "$BUCKET" --create-bucket-configuration "LocationConstraint=$REGION" >/dev/null
  echo "created"
fi
aws s3api put-public-access-block --bucket "$BUCKET" --public-access-block-configuration BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true
aws s3api put-bucket-ownership-controls --bucket "$BUCKET" --ownership-controls 'Rules=[{ObjectOwnership=BucketOwnerEnforced}]'
aws s3api put-bucket-encryption --bucket "$BUCKET" --server-side-encryption-configuration '{"Rules":[{"ApplyServerSideEncryptionByDefault":{"SSEAlgorithm":"AES256"}}]}'
cat > "$TMP/lifecycle.json" <<'JSON'
{"Rules":[
 {"ID":"expire-uploads","Status":"Enabled","Filter":{"Prefix":"uploads/"},"Expiration":{"Days":1}},
 {"ID":"expire-ocr","Status":"Enabled","Filter":{"Prefix":"ocr/"},"Expiration":{"Days":7}},
 {"ID":"abort-multipart","Status":"Enabled","Filter":{"Prefix":""},"AbortIncompleteMultipartUpload":{"DaysAfterInitiation":1}}]}
JSON
aws s3api put-bucket-lifecycle-configuration --bucket "$BUCKET" --lifecycle-configuration "file://$(win "$TMP/lifecycle.json")"
cat > "$TMP/cors.json" <<'JSON'
{"CORSRules":[{"AllowedMethods":["POST"],"AllowedOrigins":["http://127.0.0.1:5173","http://localhost:5173","http://127.0.0.1:4173"],"AllowedHeaders":["*"],"ExposeHeaders":["ETag"],"MaxAgeSeconds":600}]}
JSON
aws s3api put-bucket-cors --bucket "$BUCKET" --cors-configuration "file://$(win "$TMP/cors.json")"
cat > "$TMP/policy.json" <<JSON
{"Version":"2012-10-17","Statement":[{"Sid":"DenyInsecureTransport","Effect":"Deny","Principal":"*","Action":"s3:*",
 "Resource":["arn:aws:s3:::$BUCKET","arn:aws:s3:::$BUCKET/*"],"Condition":{"Bool":{"aws:SecureTransport":"false"}}}]}
JSON
aws s3api put-bucket-policy --bucket "$BUCKET" --policy "file://$(win "$TMP/policy.json")"
aws s3api put-bucket-tagging --bucket "$BUCKET" --tagging 'TagSet=[{Key=Project,Value=KalSchoolHai},{Key=Stage,Value=localdev}]'
# The readiness probe object (/v1/ready reads ready/probe; the role may not list that prefix).
printf 'ok' > "$TMP/probe"
aws s3api put-object --bucket "$BUCKET" --key ready/probe --body "$(win "$TMP/probe")" --server-side-encryption AES256 >/dev/null
echo "private, SSE-S3, TLS-only, lifecycle and local-origin CORS set; readiness probe present"

table() { # name extra-create-args...
  local name="$1"; shift
  if aws dynamodb describe-table --table-name "$name" >/dev/null 2>&1; then echo "$name exists"; else
    # shellcheck disable=SC2086
    aws dynamodb create-table --table-name "$name" --billing-mode PAY_PER_REQUEST \
      --key-schema AttributeName=pk,KeyType=HASH AttributeName=sk,KeyType=RANGE --tags $TAGS_KV "$@" >/dev/null
    aws dynamodb wait table-exists --table-name "$name"
    echo "$name created"
  fi
}
say "DynamoDB tables (on-demand)"
table ksh-localdev-orders \
  --attribute-definitions AttributeName=pk,AttributeType=S AttributeName=sk,AttributeType=S AttributeName=gsi1pk,AttributeType=S AttributeName=gsi1sk,AttributeType=S \
  --global-secondary-indexes 'IndexName=gsi1,KeySchema=[{AttributeName=gsi1pk,KeyType=HASH},{AttributeName=gsi1sk,KeyType=RANGE}],Projection={ProjectionType=ALL}'
table ksh-localdev-verifications --attribute-definitions AttributeName=pk,AttributeType=S AttributeName=sk,AttributeType=S
table ksh-localdev-ops --attribute-definitions AttributeName=pk,AttributeType=S AttributeName=sk,AttributeType=S
for t in ksh-localdev-verifications ksh-localdev-ops; do
  if [[ "$(aws dynamodb describe-time-to-live --table-name "$t" --query TimeToLiveDescription.TimeToLiveStatus --output text)" != ENABLED ]]; then
    aws dynamodb update-time-to-live --table-name "$t" --time-to-live-specification Enabled=true,AttributeName=expiresAt >/dev/null && echo "$t TTL expiresAt enabled"
  fi
done

say "SSM parameters"
if aws ssm get-parameter --name /ksh/localdev/flags >/dev/null 2>&1; then echo "/ksh/localdev/flags exists"; else
  # shellcheck disable=SC2086
  aws ssm put-parameter --name /ksh/localdev/flags --type String --tier Standard --description "Kal School Hai Mode B runtime flags." \
    --value '{"pause":false,"bedrockEnabled":false,"dailyCap":300,"retainUploads":false}' --tags $TAGS_KV >/dev/null
  echo "/ksh/localdev/flags created"
fi
if aws ssm describe-parameters --parameter-filters Key=Name,Values=/ksh/localdev/ip-hash-secret --query 'Parameters[0].Name' --output text | grep -q ip-hash-secret; then
  echo "/ksh/localdev/ip-hash-secret exists"
else
  # The value is generated here, written only to a private temporary file for the CLI, and never printed.
  node -e 'const c=require("crypto");require("fs").writeFileSync(process.argv[1],JSON.stringify({Name:"/ksh/localdev/ip-hash-secret",Type:"SecureString",Tier:"Standard",Description:"Kal School Hai Mode B IP-hash key",Value:c.randomBytes(32).toString("hex"),Tags:[{Key:"Project",Value:"KalSchoolHai"},{Key:"Stage",Value:"localdev"}]}),{mode:0o600})' "$TMP/secret.json"
  aws ssm put-parameter --cli-input-json "file://$(win "$TMP/secret.json")" >/dev/null
  rm -f "$TMP/secret.json"
  echo "/ksh/localdev/ip-hash-secret created (SecureString, aws/ssm key)"
fi

say "IAM role $ROLE_NAME"
cat > "$TMP/trust.json" <<JSON
{"Version":"2012-10-17","Statement":[{"Sid":"DeveloperOnly","Effect":"Allow","Principal":{"AWS":"$DEV_ROLE_ARN"},"Action":"sts:AssumeRole"}]}
JSON
sed -e "s/{{ACCOUNT_ID}}/$ACCOUNT/g" -e "s/{{REGION}}/$REGION/g" "$ROOT/infra/local-data/app-role-policy.json" > "$TMP/role-policy.json"
if aws iam get-role --role-name "$ROLE_NAME" >/dev/null 2>&1; then
  aws iam update-assume-role-policy --role-name "$ROLE_NAME" --policy-document "file://$(win "$TMP/trust.json")"
  echo "exists (trust policy refreshed)"
else
  aws iam create-role --role-name "$ROLE_NAME" --max-session-duration 3600 --description "Kal School Hai Mode B: local app data access (S3, DynamoDB, SSM)" \
    --assume-role-policy-document "file://$(win "$TMP/trust.json")" --tags $TAGS_KV >/dev/null
  echo "created"
fi
aws iam put-role-policy --role-name "$ROLE_NAME" --policy-name ksh-localdev-app-data --policy-document "file://$(win "$TMP/role-policy.json")"
APP_ROLE_ARN="$(aws iam get-role --role-name "$ROLE_NAME" --query Role.Arn --output text)"
echo "least-privilege policy set (infra/local-data/app-role-policy.json)"

say "Profile $APP_PROFILE"
aws configure set role_arn "$APP_ROLE_ARN" --profile "$APP_PROFILE"
aws configure set source_profile "$DEV_PROFILE" --profile "$APP_PROFILE"
aws configure set region "$REGION" --profile "$APP_PROFILE"
aws configure set duration_seconds 3600 --profile "$APP_PROFILE"
aws configure set role_session_name ksh-localdev --profile "$APP_PROFILE"
echo "set (role_arn, source_profile=$DEV_PROFILE, Region, 1 hour)"

say "Local configuration (.ksh-localdev/, git-ignored)"
cat > "$STATE/config.env" <<EOF
# Generated by npm run aws:setup. Account and Region of this checkout's Mode B resources. No credentials.
KSH_ACCOUNT_ID=$ACCOUNT
KSH_REGION=$REGION
EOF
node -e '
const [acct, region, bucket, out] = process.argv.slice(1);
const p = {
  STAGE: "dev", LOG_LEVEL: "INFO", ADAPTERS: "sam-aws-data",
  TABLE_ORDERS: "ksh-localdev-orders", TABLE_VERIFICATIONS: "ksh-localdev-verifications", TABLE_OPS: "ksh-localdev-ops",
  BUCKET_DATA: bucket, BUCKET_CORPUS: bucket, PROCESS_FUNCTION_NAME: "ProcessFunction",
  IP_HASH_SECRET_PARAM: "/ksh/localdev/ip-hash-secret", FLAGS_PARAM: "/ksh/localdev/flags",
  KSH_LOCAL_LAMBDA_ENDPOINT: "http://host.docker.internal:3001",
  KSH_EXPECTED_ACCOUNT_ID: acct, KSH_EXPECTED_REGION: region, KSH_EXPECTED_ROLE_NAME: "ksh-localdev-app",
  KSH_RATE_PER_HOUR: "200", AWS_EC2_METADATA_DISABLED: "true",
  OCR_PROVIDER: "tesseract", OCR_PROVIDER_FALLBACK: "none", ENABLE_TEXTRACT: "false", ENABLE_BEDROCK: "false", TESSERACT_LANGS: "eng+hin",
};
require("fs").writeFileSync(out, JSON.stringify({ Parameters: p }, null, 2) + "\n");
' "$ACCOUNT" "$REGION" "$BUCKET" "$STATE/env.sam-aws-data.json"
: > "$STATE/no-aws-config"; : > "$STATE/no-aws-credentials"
echo "written"

say "Saved orders and SYNTHETIC demo orders -> ksh-localdev-orders"
(cd "$ROOT" && KSH_ALLOW_LIVE_AWS=1 TABLE_ORDERS=ksh-localdev-orders TABLE_OPS=ksh-localdev-ops BUCKET_CORPUS="$BUCKET" \
  npx tsx scripts/corpus-publish.ts --stage dev --include-demo --apply --actor ksh-localdev-setup)

say "Mode B setup complete. Start the app with: npm run aws:start"
