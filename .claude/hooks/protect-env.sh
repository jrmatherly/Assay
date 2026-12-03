#!/usr/bin/env bash
# PreToolUse (Edit|Write): refuse edits to .env files, which hold secrets. .env.example stays editable.
# Exit 2 blocks the tool call and shows stderr to Claude. Fails closed: without jq, or on input it
# cannot parse, the edit is blocked.
set -uo pipefail

block() { echo "Blocked: $1" >&2; exit 2; }

command -v jq >/dev/null || block "the .env guard needs jq, which is not installed. Install jq, or ask the user to make this edit."
file_path="$(jq -r '.tool_input.file_path // empty')" || block "the .env guard could not read the tool input."
[ -n "$file_path" ] || exit 0

file_path="${file_path//\\//}"
# macOS file systems are case-insensitive: .ENV.local is the same file as .env.local.
lower_name() { printf '%s' "${1##*/}" | tr '[:upper:]' '[:lower:]'; }
names=("$(lower_name "$file_path")")
# A symlink named anything can point at an .env file.
[ -L "$file_path" ] && names+=("$(lower_name "$(readlink "$file_path")")")

for n in "${names[@]}"; do
  case "$n" in
    .env.example) ;;
    .env | .env.*)
      block "$n holds secrets and is not edited by Claude. Document new variables in .env.example and ask the user to set the value in $n." ;;
  esac
done
exit 0
