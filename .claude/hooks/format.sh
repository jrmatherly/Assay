#!/usr/bin/env bash
# PostToolUse (Edit|Write): format the edited file with the repo's own prettier.
# Does nothing before `pnpm install`, for files outside the project, and never fails the tool call.
set -euo pipefail

file_path="$(jq -r '.tool_input.file_path // empty' 2>/dev/null || true)"
project_dir="${CLAUDE_PROJECT_DIR:-$PWD}"
prettier="${project_dir}/node_modules/.bin/prettier"

[[ -n "$file_path" && -f "$file_path" && -x "$prettier" ]] || exit 0
[[ "$file_path" == "${project_dir}/"* ]] || exit 0

"$prettier" --write --ignore-unknown --log-level silent "$file_path" >/dev/null 2>&1 || true
exit 0
