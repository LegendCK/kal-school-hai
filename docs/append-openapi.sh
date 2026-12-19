#!/usr/bin/env bash
# Regenerates section 9 of API_SPECIFICATION.md from openapi/openapi.yaml.
set -euo pipefail
cd "$(dirname "$0")"
marker='```yaml'
# keep everything up to and including the first "```yaml" line that follows the section 9 heading
awk -v m="$marker" 'BEGIN{seen=0} {print} /^## 9\. OpenAPI/ {seen=1} seen && $0==m {exit}' API_SPECIFICATION.md > API_SPECIFICATION.md.tmp
cat openapi/openapi.yaml >> API_SPECIFICATION.md.tmp
printf '```\n' >> API_SPECIFICATION.md.tmp
mv API_SPECIFICATION.md.tmp API_SPECIFICATION.md
