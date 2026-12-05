#!/usr/bin/env bash
# Prints version=<major>.<minor>.<patch> and exits 0 when the ref is a tag (REF_TYPE), REF_NAME is
# a plain release tag (v1.2.3, nothing before or after), APP_URL and the docs site's DOCS_*
# values are not blank (DOCS_SMTP_PROVIDER only when DOCS_DATA_SERVICES lists smtp),
# HAS_SCRUB_DENYLIST is "true", and ci.yml has a successful run, started by a push, for the commit
# (GITHUB_SHA, asked of GitHub with gh and GH_TOKEN). Otherwise exits 1 and says why on stderr.
# The DOCS_* checks test blankness only: the docs build, the release's first build, rejects a
# malformed value before anything is pushed.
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

require_var() {
  local value=${!1:-}
  if [[ -z "${value//[[:space:]]/}" ]]; then
    echo "$1 is not set. Add it as a repository variable before tagging a release (docs/internal/SELF_HOSTING.md)." >&2
    exit 1
  fi
}
for name in DOCS_OPERATOR_NAME DOCS_CONTACT_EMAIL DOCS_GOVERNING_LAW DOCS_DATA_LOCATION DOCS_DATA_SERVICES DOCS_LEGAL_EFFECTIVE_DATE; do
  require_var "$name"
done
IFS=, read -r -a services <<<"$DOCS_DATA_SERVICES"
has_stripe=false
for service in "${services[@]}"; do
  if [[ "$service" =~ ^[[:space:]]*smtp[[:space:]]*$ ]]; then
    require_var DOCS_SMTP_PROVIDER
  fi
  [[ "$service" =~ ^[[:space:]]*stripe[[:space:]]*$ ]] && has_stripe=true
done
# The privacy page lists who receives data; with payments on, Stripe does.
if [[ "${PAYMENTS_ENABLED:-}" == true && "$has_stripe" != true ]]; then
  echo "NEXT_PUBLIC_HUST_PAYMENTS_ENABLED is true but DOCS_DATA_SERVICES does not list stripe, so the privacy page would leave Stripe out. Add stripe before tagging a release." >&2
  exit 1
fi
# BuildKit leaves secrets out of its cache key, so a docs build alone cannot be trusted to refuse
# a missing denylist.
if [[ "${HAS_SCRUB_DENYLIST:-}" != true ]]; then
  echo "The DOCS_SCRUB_DENYLIST secret is not set, so the docs pages cannot be scrubbed. Add it as a repository secret before tagging a release (docs/internal/SELF_HOSTING.md)." >&2
  exit 1
fi

# CI must have passed on this exact commit: the release runs no tests itself, and a tag can be
# pushed while CI is still running or after it failed. Only a run that a push started counts: a
# pull request run is listed under the same commit but tests a merge commit.
sha=${GITHUB_SHA:-}
# GitHub ignores an empty head_sha and would then count every successful run.
if [[ ! "$sha" =~ ^[0-9a-f]{40}$ ]]; then
  echo "GITHUB_SHA is \"$sha\", not a full commit SHA, so the CI run for this commit cannot be looked up." >&2
  exit 1
fi
# The conclusion is read from each run, not asked for with status=success: that filter can leave
# a run out for minutes after it passes, which refused a tag pushed on a green commit. The commit
# and the event are checked again on each run for the same reason: the query's filters are
# GitHub's to apply, and one of them was wrong. $sha is 40 hex characters by now.
if ! passed=$(gh api "repos/${GITHUB_REPOSITORY:-}/actions/workflows/ci.yml/runs?head_sha=$sha&event=push&per_page=100" --jq "[.workflow_runs[] | select(.head_sha == \"$sha\" and .event == \"push\" and .status == \"completed\" and .conclusion == \"success\")] | length"); then
  echo "Could not ask GitHub for the CI run of commit $sha (the error is above). Nothing was published. Re-run this workflow." >&2
  exit 1
fi
if [[ ! "$passed" =~ ^[1-9][0-9]*$ ]]; then
  echo "ci.yml has no successful push run for commit $sha." >&2
  echo "If CI is still running, wait for it to pass and re-run this workflow. If CI failed, fix it in a new commit and release that as the next version: do not move this tag." >&2
  echo "CI runs on the last commit of a push and not at all on a docs-only push, so tag the last commit CI ran on. Nothing was published under this tag. A repository ruleset stops a release tag being moved or deleted, so either release that commit as the next version, or disable the ruleset, delete this tag, re-enable it and tag again (docs/internal/SELF_HOSTING.md)." >&2
  exit 1
fi

echo "version=$version"
