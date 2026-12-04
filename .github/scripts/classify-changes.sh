#!/usr/bin/env bash
# Prints docs_only=true when every changed file (stdin, one per line) matches a pattern in
# DOCS_ONLY_PATHS (one per line), else docs_only=false. A pattern ending in /** matches any path
# under that folder; any other pattern matches that exact path. Patterns are compared as strings,
# never expanded as globs.
set -euo pipefail

# A read loop, not mapfile, so the macOS system bash (3.2) runs it too.
patterns=()
while IFS= read -r pattern; do patterns+=("$pattern"); done <<<"${DOCS_ONLY_PATHS:-}"

matches() {
  local file=$1 pattern
  for pattern in "${patterns[@]}"; do
    [[ -z "$pattern" ]] && continue
    if [[ "$pattern" == */\*\* ]]; then
      [[ "$file" == "${pattern%\*\*}"* ]] && return 0
    elif [[ "$file" == "$pattern" ]]; then
      return 0
    fi
  done
  return 1
}

count=0
while IFS= read -r file || [[ -n "$file" ]]; do
  [[ -z "$file" ]] && continue
  count=$((count + 1))
  if ! matches "$file"; then
    echo "docs_only=false"
    exit 0
  fi
done

if ((count > 0)); then echo "docs_only=true"; else echo "docs_only=false"; fi
