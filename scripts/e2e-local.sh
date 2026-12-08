#!/usr/bin/env bash
# Runs Playwright E2E locally the way CI's e2e-tests job does, with no apps/web/.env.local:
# a fresh database, the schema pushed, the seed, and CI's placeholder settings as environment
# variables. Keep the variables in step with that job in .github/workflows/ci.yml.
#
#   scripts/e2e-local.sh [playwright args]     e.g. scripts/e2e-local.sh tests/e2e/authed/recommended.authed.spec.ts
#
# E2E_PG_URL        local server URL with no database or query string
#                   (default: the assay-it-pg test container on port 55450)
# E2E_DB            database to DROP and recreate (default: e2e_local)
# E2E_PG_CONTAINER  container whose psql runs when psql isn't installed; it must be the one
#                   published on port 55450 (default: assay-it-pg)
#
# Start the default container with:
#   docker run -d --name assay-it-pg -e POSTGRES_PASSWORD=postgres -p 55450:5432 postgres:18
set -euo pipefail

cd "$(dirname "$0")/.."

pg_url="${E2E_PG_URL:-postgresql://postgres:postgres@localhost:55450}"
db="${E2E_DB:-e2e_local}"

case "$db" in
  *[!a-z0-9_]* | "") echo "E2E_DB must be a plain lowercase name, got '$db'" >&2; exit 2 ;;
esac

# The script drops a database, so it only talks to a server on this machine.
case "$pg_url" in
  *@localhost:* | *@127.0.0.1:*) ;;
  *) echo "E2E_PG_URL must look like postgresql://user:pass@localhost:port or @127.0.0.1:port" >&2; exit 2 ;;
esac

# Playwright reuses any server already on 8443 locally, which would test that server's code
# and database instead of this checkout's.
command -v lsof >/dev/null || { echo "lsof is needed to check port 8443" >&2; exit 1; }
if lsof -nP -iTCP:8443 -sTCP:LISTEN >/dev/null 2>&1; then
  echo "Port 8443 is in use. Stop that server first." >&2
  exit 1
fi

if [ -e apps/web/.env.local ]; then
  echo "warning: next dev also loads apps/web/.env.local; settings this script leaves unset come from it" >&2
fi

recreate=(-v ON_ERROR_STOP=1 -qc "DROP DATABASE IF EXISTS $db WITH (FORCE)" -c "CREATE DATABASE $db")
if command -v psql >/dev/null; then
  psql "$pg_url/postgres" "${recreate[@]}"
elif [ -z "${E2E_PG_URL:-}" ]; then
  docker exec "${E2E_PG_CONTAINER:-assay-it-pg}" psql -U postgres "${recreate[@]}"
else
  # The container fallback can't reach the server E2E_PG_URL names.
  echo "psql is needed when E2E_PG_URL is set" >&2
  exit 1
fi

export DATABASE_URL="$pg_url/$db"
pnpm db:push
pnpm db:seed

# next dev writes apps/web/AGENTS.md; remove it again unless it was already there.
agents_file=apps/web/AGENTS.md
[ -e "$agents_file" ] && had_agents=1 || had_agents=0
trap '[ "$had_agents" = 1 ] || rm -f "$agents_file"' EXIT

# One worker, as in CI: every authed spec signs in as the same rate-limited user.
PORT=8443 \
BETTER_AUTH_SECRET=test-secret-at-least-32-characters-long \
BETTER_AUTH_URL=http://localhost:8443 \
NEXT_PUBLIC_SUPABASE_URL=https://test.supabase.co \
NEXT_PUBLIC_SUPABASE_ANON_KEY=test-anon-key \
NEXT_PUBLIC_APP_URL=http://localhost:8443 \
NEXT_PUBLIC_APP_NAME=Assay \
NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY=pk_test_placeholder \
LINKEDIN_CLIENT_ID=ci-dummy LINKEDIN_CLIENT_SECRET=ci-dummy \
GITHUB_CLIENT_ID=ci-dummy GITHUB_CLIENT_SECRET=ci-dummy \
GOOGLE_CLIENT_ID=ci-dummy GOOGLE_CLIENT_SECRET=ci-dummy \
FACEBOOK_CLIENT_ID=ci-dummy FACEBOOK_CLIENT_SECRET=ci-dummy \
TWITTER_CLIENT_ID=ci-dummy TWITTER_CLIENT_SECRET=ci-dummy \
  pnpm exec playwright test --workers=1 "$@"
