#!/usr/bin/env bash
# PreToolUse (Edit|Write): refuse edits to .env files, which hold secrets. .env.example stays editable.
# Exit 2 blocks the tool call and shows stderr to Claude. Needs jq: without it the hook fails open with a notice.
set -euo pipefail

file_path="$(jq -r '.tool_input.file_path // empty')"
file_path="${file_path//\\//}"
name="${file_path##*/}"

case "$name" in
  .env.example) exit 0 ;;
  .env | .env.*)
    echo "Blocked: ${name} holds secrets and is not edited by Claude. Document new variables in .env.example and ask the user to set the value in ${name}." >&2
    exit 2
    ;;
esac
exit 0
