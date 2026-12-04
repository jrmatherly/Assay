#!/usr/bin/env bash
# Exits 0 when every job in RESULTS (space-separated job=result pairs) succeeded, or was skipped
# while DOCS_ONLY is true. Any other result, or no results at all, exits 1 and names the job.
set -euo pipefail

read -r -a pairs <<<"${RESULTS:-}"
if ((${#pairs[@]} == 0)); then
  echo "No job results were given." >&2
  exit 1
fi

failed=0
for pair in "${pairs[@]}"; do
  job=${pair%%=*}
  result=${pair#*=}
  case "$result" in
    success) ;;
    skipped)
      if [[ "${DOCS_ONLY:-}" != "true" ]]; then
        echo "$job was skipped on a change that is not docs-only." >&2
        failed=1
      fi
      ;;
    *)
      echo "$job ended with $result." >&2
      failed=1
      ;;
  esac
done
exit "$failed"
