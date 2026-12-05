# syntax=docker/dockerfile:1
# Scrubs, tests, builds and lints the docs site (apps/docs) into an nginx image
# that serves it under /docs/. Build from the repository root, with the git
# directory for each page's "Last updated" date and the private denylist for the
# scrub:
#   docker build -f .deploy/docs/Dockerfile --build-context gitdir=.git \
#     --secret id=scrub_denylist,src=private/docs-scrub-denylist.txt \
#     --build-arg NEXT_PUBLIC_APP_URL=... (each ARG below) -t assay-docs .
# Both are required: a build that cannot read the history or the denylist fails
# instead of shipping pages without dates or without the scrub. A missing or
# malformed build argument fails the build, naming it (src/lib/operator.ts).

FROM scratch AS gitdir

FROM node:26.13.1-alpine@sha256:6bd9ab43c0ec0190ca7b2d193906cb8b7edf6e7f4afa43ddeccd6452710bffb5 AS build
RUN apk add --no-cache git bash
# node:26 images no longer bundle corepack (Node 25+ dropped it): install it first.
RUN npm install -g corepack@0.36.0 && corepack enable
WORKDIR /repo/apps/docs
COPY apps/docs/package.json apps/docs/pnpm-lock.yaml apps/docs/pnpm-workspace.yaml ./
RUN --mount=type=cache,target=/root/.local/share/pnpm/store pnpm install --frozen-lockfile
COPY apps/docs ./
# The pricing page imports the app's plans, so the page and the app cannot disagree.
COPY packages/stripe/src/plans.ts /repo/packages/stripe/src/plans.ts
RUN --mount=type=secret,id=scrub_denylist,required=true \
    SCRUB_DENYLIST=/run/secrets/scrub_denylist ./scrub-check.sh
RUN pnpm test

# Operator values, filled into the pages at build time.
ARG NEXT_PUBLIC_APP_URL
ARG NEXT_PUBLIC_APP_NAME
ARG NEXT_PUBLIC_HUST_PAYMENTS_ENABLED
ARG DOCS_OPERATOR_NAME
ARG DOCS_CONTACT_EMAIL
ARG DOCS_GOVERNING_LAW
ARG DOCS_DATA_LOCATION
ARG DOCS_DATA_SERVICES
ARG DOCS_SMTP_PROVIDER
ARG DOCS_LEGAL_EFFECTIVE_DATE
ARG SOURCE_URL
# The mounted .git belongs to another uid, which git refuses without
# safe.directory. A shallow clone would leave every page without a date, and
# nimbus-docs only warns, so both stop the build here. The lint runs after the
# build, because nimbus-docs reads its rule set from the .nimbus/lint.json that
# only a build writes. dist/_headers is Nimbus's Cloudflare Pages header file
# (agent-discovery Link headers, content types): nginx never reads it and would
# serve it as a file. nginx.conf sets the .md and .txt types itself.
RUN --mount=type=bind,from=gitdir,target=/repo/.git \
    set -eu; \
    git config --global --add safe.directory /repo; \
    git rev-parse --git-dir >/dev/null; \
    if [ "$(git rev-parse --is-shallow-repository)" = true ]; then \
      echo "Shallow clone: fetch full history (fetch-depth: 0), or pages lose their dates." >&2; exit 1; \
    fi; \
    pnpm build; \
    [ -f dist/index.html ] || { echo "No pages were built." >&2; exit 1; }; \
    unfilled=$(grep -rlE '@@[A-Z_]+@@' dist || true); \
    if [ -n "$unfilled" ]; then \
      echo "Files with an unfilled @@KEY@@ token:" >&2; echo "$unfilled" >&2; exit 1; \
    fi; \
    pnpm lint:docs; \
    pnpm typecheck; \
    undated=$(find dist -name index.html -exec grep -L '<time datetime=' {} + || true); \
    if [ -n "$undated" ]; then \
      echo "Pages without a Last updated date (not committed, or the history is unreadable):" >&2; \
      echo "$undated" >&2; exit 1; \
    fi; \
    rm -f dist/_headers

FROM nginxinc/nginx-unprivileged:stable-alpine@sha256:f5116ed4606f3eb015dd4a8e28cb9b351476dc0ad4bc6e9f93b19cec130cdf03
ARG SOURCE_URL
ARG GIT_SHA
LABEL org.opencontainers.image.source=${SOURCE_URL} \
      org.opencontainers.image.revision=${GIT_SHA}
COPY .deploy/docs/nginx.conf /etc/nginx/conf.d/default.conf
COPY .deploy/docs/security-headers.conf /etc/nginx/security-headers.conf
COPY --from=build /repo/apps/docs/dist /usr/share/nginx/html/docs
