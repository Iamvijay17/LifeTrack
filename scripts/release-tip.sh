#!/usr/bin/env bash
# Says whether HEAD (the tip of main) is the commit CI tested plus nothing but its version bump. Used by .github/workflows/android-release.yml.
#   bash scripts/release-tip.sh <sha that CI tested>     prints ok=true or ok=false; the reason goes to stderr
# A missing bump is an error: the build would carry the previous version's number.
set -euo pipefail
tested="${1:?the commit CI tested}"

if ! git merge-base --is-ancestor "$tested" HEAD; then
  echo "main no longer contains $tested." >&2
  echo "ok=false"; exit 0
fi
subjects=$(git log --first-parent --format=%s "$tested..HEAD")
if [ -z "$subjects" ]; then
  echo "::error::Version bump has not run for $tested. Run Android release by hand once it has." >&2
  exit 1
fi
if grep -qvE '^chore: version [0-9]+\.[0-9]+\.[0-9]+$' <<<"$subjects"; then
  echo "Something newer was merged after $tested. Its own CI run starts the next release." >&2
  echo "ok=false"; exit 0
fi
echo "ok=true"
