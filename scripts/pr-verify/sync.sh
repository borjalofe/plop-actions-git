#!/usr/bin/env bash
# Keep the vendored gate identical to the skill that owns it.
#
# CI cannot check this: the runner has no access to the skill directory. Run it on a
# machine that does, before touching the vendored copy.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source_dir="${PR_VERIFY_SOURCE:-$HOME/.agents/skills/pr-verify}"
mode="${1:-check}"
case "$mode" in
  --check) mode=check ;;
  --refresh) mode=refresh ;;
esac

pairs=(
  "scripts/verify_pr.py:verify_pr.py"
  "tests/test_verify_pr.py:tests/test_verify_pr.py"
)

if [ "$mode" = "refresh" ]; then
  if [ ! -d "$source_dir" ]; then
    echo "source not found: $source_dir (set PR_VERIFY_SOURCE)" >&2
    exit 4
  fi
  for pair in "${pairs[@]}"; do
    cp "$source_dir/${pair%%:*}" "$here/${pair##*:}"
    echo "refreshed ${pair##*:}"
  done
  exit 0
fi

if [ "$mode" != "check" ]; then
  echo "usage: sync.sh [check|refresh]" >&2
  exit 2
fi

if [ ! -d "$source_dir" ]; then
  echo "cannot check drift: source not found: $source_dir (set PR_VERIFY_SOURCE)" >&2
  exit 4
fi

status=0
for pair in "${pairs[@]}"; do
  if cmp -s "$source_dir/${pair%%:*}" "$here/${pair##*:}"; then
    echo "same    ${pair##*:}"
  else
    echo "DRIFT   ${pair##*:}" >&2
    status=1
  fi
done
exit "$status"
