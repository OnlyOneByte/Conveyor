#!/usr/bin/env bash
set -euo pipefail

if command -v sha256sum >/dev/null; then
  hash=(sha256sum)
elif command -v shasum >/dev/null; then
  hash=(shasum -a 256)
else
  echo "os-refresh-key: neither sha256sum nor shasum is installed" >&2
  exit 1
fi

lists=""
for suite in debian/bookworm debian/bookworm-updates debian-security/bookworm-security \
  debian/trixie debian/trixie-updates debian-security/trixie-security; do
  url="https://deb.debian.org/${suite%%/*}/dists/${suite#*/}/InRelease"
  release=$(curl -fsS --retry 3 --max-time 20 "$url")
  found=$(printf '%s\n' "$release" | sed -n '/^SHA256:/,/^[^ ]/p' |
    grep -E ' main/binary-(amd64|arm64)/Packages$' || true)
  if [ "$(printf '%s' "$found" | grep -c .)" -ne 2 ]; then
    echo "os-refresh-key: $url lists no SHA256 for main/binary-amd64 and arm64 Packages" >&2
    exit 1
  fi
  lists+="$suite"$'\n'"$found"$'\n'
done
digest=$(printf '%s' "$lists" | "${hash[@]}")
printf '%s\n' "${digest:0:16}"
