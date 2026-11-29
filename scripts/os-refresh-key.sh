#!/usr/bin/env bash
set -euo pipefail

day=${1:-$(date -u +%F)}
stamps=""
for suite in bookworm-security trixie-security; do
  url="https://deb.debian.org/debian-security/dists/$suite/InRelease"
  published=$(curl -fsS --retry 3 --max-time 20 "$url" | sed -n 's/^Date: //p' | head -n 1)
  if [ -z "$published" ]; then
    echo "os-refresh-key: no Date line in $url" >&2
    exit 1
  fi
  stamps+="$suite $published"$'\n'
done
printf '%s-%s\n' "$day" "$(printf '%s' "$stamps" | sha256sum | cut -c1-12)"
