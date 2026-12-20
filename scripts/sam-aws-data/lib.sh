# Shared helpers for the Mode B scripts (sourced, not run). Mode B: the app's Lambda functions run locally under SAM
# CLI; S3, DynamoDB and SSM are the real services in the project's Region. Nothing here deploys the application.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
STATE="$ROOT/.ksh-localdev"          # git-ignored: config.env, env.sam-aws-data.json, pids, logs
REGION="ap-south-1"                  # project decision (Mumbai); the scripts refuse any other Region
ROLE_NAME="ksh-localdev-app"
APP_PROFILE="ksh-localdev"           # named profile that assumes ROLE_NAME
DEV_PROFILE="${KSH_DEVELOPER_PROFILE:-default}"   # the developer's own sign-in (aws login)
API_PORT=3000
LAMBDA_PORT=3001
WEB_PORT=5173

export AWS_PAGER="" MSYS_NO_PATHCONV=1 AWS_EC2_METADATA_DISABLED=true SAM_CLI_TELEMETRY=0
# Never inherit credentials or opt-ins from the calling shell.
unset AWS_ACCESS_KEY_ID AWS_SECRET_ACCESS_KEY AWS_SESSION_TOKEN AWS_SECURITY_TOKEN AWS_DEFAULT_PROFILE AWS_PROFILE \
  AWS_ENDPOINT_URL AWS_CONTAINER_CREDENTIALS_FULL_URI AWS_CONTAINER_CREDENTIALS_RELATIVE_URI KSH_ALLOW_LIVE_AWS KSH_ALLOW_AWS_DATA

# Windows form of a path for Windows programs (node, aws, sam): path conversion is off (MSYS_NO_PATHCONV=1).
win() { cygpath -m "$1" 2>/dev/null || printf '%s' "$1"; }

say() { printf '\n== %s\n' "$*"; }
die() { printf '\nERROR: %s\n' "$*" >&2; exit 1; }
mask() { local a="$1"; printf '%s****%s' "${a:0:4}" "${a: -4}"; }

# Tools: Node 22.12+ (a portable build under ~/tools is used if present), the AWS CLI, SAM CLI, Docker.
find_tools() {
  local n="$HOME/tools/node-v26.15.1-win-x64"
  if [[ -d "$n" ]]; then export PATH="$n:$PATH"; fi
  command -v node >/dev/null || die "Node.js 22.12 or later is required (see docs/submission/LOCAL_SETUP.md)"
  node -e 'const [a,b]=process.versions.node.split(".").map(Number); process.exit(a>22||(a===22&&b>=12)?0:1)' || die "Node.js 22.12 or later is required; found $(node -v)"
  if ! command -v sam >/dev/null; then
    for d in "${APPDATA:-}"/Python/Python3*/Scripts; do [[ -x "$d/sam.exe" || -x "$d/sam" ]] && export PATH="$d:$PATH"; done
  fi
  command -v sam >/dev/null || die "AWS SAM CLI is required (pip install --user aws-sam-cli)"
  command -v aws >/dev/null || die "AWS CLI v2 is required"
  command -v docker >/dev/null || die "Docker Desktop is required"
  docker info >/dev/null 2>&1 || die "Docker Desktop is not running"
  export PATH="$ROOT/node_modules/.bin:$PATH"
}

load_state() {
  [[ -f "$STATE/config.env" ]] || die "Mode B is not set up yet. Run: npm run aws:setup"
  # shellcheck disable=SC1091
  source "$STATE/config.env"
  [[ "${KSH_REGION:-}" == "$REGION" ]] || die "configured Region ${KSH_REGION:-none} is not $REGION"
  BUCKET="ksh-localdev-data-$KSH_ACCOUNT_ID-$REGION"
}

# Temporary credentials of the dedicated role, exported to this script's processes only (never written to disk).
# Fails unless they are the dedicated role in the expected account.
assume_app_role() {
  local out
  out="$(aws configure export-credentials --profile "$APP_PROFILE" --format env-no-export 2>/dev/null)" \
    || die "could not get $ROLE_NAME credentials through the '$APP_PROFILE' profile. Sign in first (aws login), then retry"
  eval "export $(printf '%s' "$out" | grep -E '^AWS_(ACCESS_KEY_ID|SECRET_ACCESS_KEY|SESSION_TOKEN)=' | tr '\n' ' ')"
  [[ -n "${AWS_SESSION_TOKEN:-}" ]] || die "the $APP_PROFILE credentials are not temporary"
  local arn acct
  arn="$(aws sts get-caller-identity --region "$REGION" --query Arn --output text)"
  acct="$(aws sts get-caller-identity --region "$REGION" --query Account --output text)"
  [[ "$acct" == "$KSH_ACCOUNT_ID" ]] || die "the $APP_PROFILE credentials belong to another account"
  [[ "$arn" == arn:aws:sts::"$KSH_ACCOUNT_ID":assumed-role/"$ROLE_NAME"/* ]] || die "the $APP_PROFILE credentials are not the $ROLE_NAME role"
  # From here on no profile or config file can add other credentials.
  export AWS_CONFIG_FILE="$(win "$STATE/no-aws-config")" AWS_SHARED_CREDENTIALS_FILE="$(win "$STATE/no-aws-credentials")" AWS_REGION="$REGION" AWS_DEFAULT_REGION="$REGION"
}

# Windows process id listening on 127.0.0.1:<port>, if any.
pid_on_port() { netstat -ano 2>/dev/null | awk -v a="127.0.0.1:$1" '$2 == a && $4 == "LISTENING" {print $5; exit}'; }

wait_http() { # url seconds
  local i
  for ((i = 0; i < $2; i++)); do curl -s -o /dev/null --max-time 2 "$1" && return 0; sleep 1; done
  return 1
}
