#!/usr/bin/env bash
# Mode B status: which local parts answer, and the API's health and readiness (S3, DynamoDB, SSM through the app).
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"
check() { curl -s -o /dev/null --max-time 3 "$2" && echo "up    $1 ($2)" || echo "down  $1 ($2)"; }
check "web app" "http://127.0.0.1:$WEB_PORT/"
check "SAM local API" "http://127.0.0.1:$API_PORT/v1/health"
check "SAM local Lambda endpoint" "http://127.0.0.1:$LAMBDA_PORT/"
echo "health: $(curl -s --max-time 60 "http://127.0.0.1:$API_PORT/v1/health" || echo unavailable)"
echo "ready:  $(curl -s --max-time 60 "http://127.0.0.1:$API_PORT/v1/ready" || echo unavailable)"
