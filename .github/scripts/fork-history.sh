#!/usr/bin/env bash
# Exits 1 when HEAD carries upstream history past the fork point: the fork ports upstream
# changes one commit at a time and never merges them. Holds while every merge base of HEAD and
# upstream's branch is at or before the watermark's forkPointSha; a `git merge` or `git pull` of
# upstream, in any spelling, moves one past it. Needs full history (fetch-depth: 0).
# If upstream cannot be fetched, it warns and exits 0: this detects a merge, it is not a gate
# on upstream's availability.
set -euo pipefail

watermark=docs/upstream-review/watermark.json
fork=$(jq -er .forkPointSha "$watermark")
url=$(jq -er .upstreamUrl "$watermark")
branch=$(jq -er .upstreamBranch "$watermark")
[[ "$url" =~ ^https://github\.com/[A-Za-z0-9._/-]+$ ]] || { echo "::error::$watermark upstreamUrl is not a GitHub https URL: $url" >&2; exit 1; }

if ! git fetch --no-tags --quiet -- "$url" "$branch"; then
  echo "::warning::Could not fetch $url $branch; fork history not checked."
  exit 0
fi

# A merge base past the fork point means upstream commits are in HEAD. One at or before it is
# fine: upstream may have rewritten its branch. No merge base (unrelated history) is fine too.
for base in $(git merge-base --all HEAD FETCH_HEAD || true); do
  if ! git merge-base --is-ancestor "$base" "$fork"; then
    echo "::error::HEAD shares history with upstream past the fork point: merge base $base, forkPointSha $fork ($watermark). Upstream changes are ported, never merged; see the upstream-review skill." >&2
    exit 1
  fi
done
echo "No upstream $branch history past the fork point $fork."
