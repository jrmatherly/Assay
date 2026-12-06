#!/usr/bin/env bash
# Exits 1 when HEAD carries upstream history past the fork point: the fork ports upstream
# changes one commit at a time and never merges them. Holds while every merge base of HEAD and
# upstream's branch is at or before the watermark's forkPointSha; a `git merge` or `git pull` of
# upstream, in any spelling, moves one past it. Needs full history (fetch-depth: 0).
# If upstream cannot be fetched, it warns and exits 0: this detects a merge, it is not a gate
# on upstream's availability. A malformed watermark fails either way.
set -euo pipefail

watermark=docs/upstream-review/watermark.json
fork=$(jq -er .forkPointSha "$watermark")
url=$(jq -er .upstreamUrl "$watermark")
branch=$(jq -er .upstreamBranch "$watermark")
[[ "$url" =~ ^https://github\.com/[A-Za-z0-9._/-]+$ ]] || { echo "::error::$watermark upstreamUrl is not a GitHub https URL: $url" >&2; exit 1; }
# A plain branch name only: `git fetch` reads it as a refspec, and `+a:refs/heads/b` would write a local ref.
[[ "$branch" =~ ^[A-Za-z0-9][A-Za-z0-9._/-]*$ ]] && git check-ref-format "refs/heads/$branch" || { echo "::error::$watermark upstreamBranch is not a branch name: $branch" >&2; exit 1; }
# The fork started from this commit, so it is in HEAD's history; any other commit would hide a merge.
[[ "$fork" =~ ^[0-9a-f]{40}$ ]] && git merge-base --is-ancestor "$fork" HEAD 2>/dev/null || { echo "::error::$watermark forkPointSha is not a commit in HEAD's history: $fork" >&2; exit 1; }

if ! git fetch --no-tags --quiet -- "$url" "$branch"; then
  # Exit 2: upstream answered and has no such branch, a watermark typo that would turn the check off.
  rc=0; git ls-remote --exit-code -- "$url" "refs/heads/$branch" >/dev/null 2>&1 || rc=$?
  [[ $rc -eq 2 ]] && { echo "::error::$watermark upstreamBranch $branch does not exist at $url" >&2; exit 1; }
  echo "::warning::Could not fetch $url $branch; fork history not checked."
  exit 0
fi

# A merge base past the fork point means upstream commits are in HEAD. One at or before it is
# fine: upstream may have rewritten its branch. merge-base exits 1 for none, above 1 on error.
rc=0; bases=$(git merge-base --all HEAD FETCH_HEAD) || rc=$?
[[ $rc -le 1 ]] || { echo "::error::git merge-base failed (exit $rc); fork history not checked." >&2; exit 1; }
if [[ -z "$bases" ]]; then
  echo "::notice::HEAD shares no history with upstream $branch (rewritten, or the wrong repository); fork history not checked."
  exit 0
fi
for base in $bases; do
  if ! git merge-base --is-ancestor "$base" "$fork"; then
    echo "::error::HEAD shares history with upstream past the fork point: merge base $base, forkPointSha $fork ($watermark). Upstream changes are ported, never merged; see the upstream-review skill." >&2
    exit 1
  fi
done
echo "No upstream $branch history past the fork point $fork."
