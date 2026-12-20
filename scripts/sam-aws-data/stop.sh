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
else
  echo "nothing recorded as running"
fi
ids="$(docker ps -q --filter "label=sam.cli.container.type" 2>/dev/null; docker ps --format '{{.ID}} {{.Image}}' 2>/dev/null | awk '$2 ~ /^samcli\/lambda/ {print $1}')"
ids="$(printf '%s\n' "$ids" | sort -u | grep -v '^$' || true)"
if [[ -n "$ids" ]]; then docker rm -f $ids >/dev/null 2>&1 || true; echo "removed local Lambda containers"; fi
echo "Mode B stopped."
