#!/usr/bin/env bash
# Prints version=<major>.<minor>.<patch> and exits 0 when the ref is a tag (REF_TYPE), REF_NAME is
# a plain release tag (v1.2.3, nothing before or after) and APP_URL is not blank. Otherwise exits 1
# and says why.
# The tag filter on the trigger is a glob and a manual run can start from any ref, so this is the gate.
set -euo pipefail

ref=${REF_NAME:-}
# github.ref_name is the same for a tag and for a branch of that name, so the name alone would let
# a manual run from a branch called v1.2.3 publish that branch as the release.
if [[ "${REF_TYPE:-}" != tag ]]; then
  echo "\"$ref\" is not a tag. A release is published from a tag of the form v1.2.3." >&2
  exit 1
fi
if [[ ! "$ref" =~ ^v([0-9]+)\.([0-9]+)\.([0-9]+)$ ]]; then
  echo "\"$ref\" is not a release tag. Push a tag of the form v1.2.3." >&2
  exit 1
fi
version="${BASH_REMATCH[1]}.${BASH_REMATCH[2]}.${BASH_REMATCH[3]}"

url=${APP_URL:-}
if [[ -z "${url//[[:space:]]/}" ]]; then
  echo "NEXT_PUBLIC_APP_URL is not set. Add it as a repository variable before tagging a release." >&2
  exit 1
fi

echo "version=$version"
