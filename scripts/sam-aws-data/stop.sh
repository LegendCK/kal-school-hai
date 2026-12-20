#!/usr/bin/env bash
# Mode B stop: ends the web app, SAM's local API and Lambda endpoint started by aws:start, and removes the local
# Lambda containers SAM left. AWS resources are not touched (they stay for the demo).
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"
if [[ -f "$STATE/pids" ]]; then
  while read -r name pid; do
    [[ -n "${pid:-}" ]] || continue
    taskkill //PID "$pid" //T //F >/dev/null 2>&1 || kill "$pid" 2>/dev/null || true
    echo "stopped $name"
  done < "$STATE/pids"
  rm -f "$STATE/pids"
  # A start that failed half-way may leave a listener it had not recorded yet: only SAM (python) or the web app (node).
  # A child (vite under npm) can outlive its killed parent for a moment, so sweep the ports a few times.
  for _ in 1 2 3; do
    sleep 1
    for port in $API_PORT $LAMBDA_PORT $WEB_PORT; do
      pid="$(pid_on_port "$port")"
      [[ -n "$pid" ]] || continue
      if tasklist //FI "PID eq $pid" //FO CSV //NH 2>/dev/null | grep -qiE '^"(python|node)\.exe"'; then
        taskkill //PID "$pid" //T //F >/dev/null 2>&1 && echo "stopped listener on $port"
      fi
    done
  done
else
  echo "nothing recorded as running"
fi
ids="$(docker ps -q --filter "label=sam.cli.container.type" 2>/dev/null; docker ps --format '{{.ID}} {{.Image}}' 2>/dev/null | awk '$2 ~ /^samcli\/lambda/ {print $1}')"
ids="$(printf '%s\n' "$ids" | sort -u | grep -v '^$' || true)"
if [[ -n "$ids" ]]; then docker rm -f $ids >/dev/null 2>&1 || true; echo "removed local Lambda containers"; fi
echo "Mode B stopped."
