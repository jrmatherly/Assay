# syntax=docker/dockerfile:1
# ---------------------------------------------------------------------------
# Ever Hust web app (Next.js 16, pnpm 10 Turborepo monorepo) — container image
# for any container platform. Produces a lean Next.js
# "standalone" runner. Vercel ignores this file (Vercel builds from vercel.json).
# ---------------------------------------------------------------------------

FROM node:26.13.1-alpine@sha256:6bd9ab43c0ec0190ca7b2d193906cb8b7edf6e7f4afa43ddeccd6452710bffb5 AS base
# libc6-compat: some native deps expect glibc symbols on Alpine.
RUN apk add --no-cache libc6-compat
# node:26 images no longer bundle corepack (Node 25+ dropped it): install it first.
RUN npm install -g corepack@0.36.0 && corepack enable
WORKDIR /app

# ---------------------------------------------------------------------------
# Builder — install the full workspace, then build the web app + its deps.
# ---------------------------------------------------------------------------
FROM base AS builder

# NEXT_PUBLIC_* are inlined into the client bundle at BUILD time, so they must be
# present here (passed as build-args by the CI workflow). Runtime-only secrets
# (DATABASE_URL, BETTER_AUTH_SECRET, AI keys, …) are injected by k8s at runtime.
ARG NEXT_PUBLIC_APP_URL
ARG NEXT_PUBLIC_APP_NAME
ARG NEXT_PUBLIC_SUPABASE_URL
ARG NEXT_PUBLIC_SUPABASE_ANON_KEY
ARG NEXT_PUBLIC_SUPABASE_PUBLISHABLE_DEFAULT_KEY
ARG NEXT_PUBLIC_GOOGLE_MAPS_API_KEY
# Analytics / error tracking (public, inlined into the client bundle).
ARG NEXT_PUBLIC_SENTRY_DSN
ARG NEXT_PUBLIC_POSTHOG_KEY
ARG NEXT_PUBLIC_POSTHOG_HOST
# Whether the app offers Pro / credit purchases (apps/web/lib/payments.ts). Anything but the
# exact string "true" is OFF, including unset. Keep it off until Ever Hust has Stripe.
ARG NEXT_PUBLIC_HUST_PAYMENTS_ENABLED
ARG NEXT_PUBLIC_DOCS_URL
ARG NEXT_PUBLIC_MARKETING_URL
ENV NEXT_PUBLIC_APP_URL=$NEXT_PUBLIC_APP_URL \
    NEXT_PUBLIC_APP_NAME=$NEXT_PUBLIC_APP_NAME \
    NEXT_PUBLIC_SUPABASE_URL=$NEXT_PUBLIC_SUPABASE_URL \
    NEXT_PUBLIC_SUPABASE_ANON_KEY=$NEXT_PUBLIC_SUPABASE_ANON_KEY \
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_DEFAULT_KEY=$NEXT_PUBLIC_SUPABASE_PUBLISHABLE_DEFAULT_KEY \
    NEXT_PUBLIC_GOOGLE_MAPS_API_KEY=$NEXT_PUBLIC_GOOGLE_MAPS_API_KEY \
    NEXT_PUBLIC_SENTRY_DSN=$NEXT_PUBLIC_SENTRY_DSN \
    NEXT_PUBLIC_POSTHOG_KEY=$NEXT_PUBLIC_POSTHOG_KEY \
    NEXT_PUBLIC_POSTHOG_HOST=$NEXT_PUBLIC_POSTHOG_HOST \
    NEXT_PUBLIC_HUST_PAYMENTS_ENABLED=$NEXT_PUBLIC_HUST_PAYMENTS_ENABLED \
    NEXT_PUBLIC_DOCS_URL=$NEXT_PUBLIC_DOCS_URL \
    NEXT_PUBLIC_MARKETING_URL=$NEXT_PUBLIC_MARKETING_URL \
    NEXT_TELEMETRY_DISABLED=1 \
    HUSKY=0

# Install with the full lockfile for deterministic, cache-friendly builds.
# .npmrc carries `node-linker=hoisted` — required so the workspace resolves the
# same flat node_modules layout as CI/local (else e.g. `resend` won't resolve).
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json turbo.json .npmrc ./
COPY apps ./apps
COPY packages ./packages
RUN --mount=type=cache,id=pnpm,target=/root/.local/share/pnpm/store \
    pnpm install --frozen-lockfile

# Build the web app (turbo builds its workspace deps first).
RUN pnpm build

# ---------------------------------------------------------------------------
# Migrate — only what packages/db needs, to push the schema. Never seeds.
# `docker build --target migrate`. Push, not migrate: the migration files are stale.
# ---------------------------------------------------------------------------
FROM base AS migrate
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json .npmrc ./
COPY packages/db ./packages/db
COPY packages/typescript-config ./packages/typescript-config
# The hoisted linker from .npmrc ignores --filter and installs the whole workspace.
RUN --mount=type=cache,id=pnpm,target=/root/.local/share/pnpm/store \
    pnpm install --frozen-lockfile --config.node-linker=isolated --filter "@ever-hust/db..."
WORKDIR /app/packages/db
ENV HOME=/tmp
# After the install, so a new commit does not discard its layer.
ARG GIT_SHA=""
ARG SOURCE_URL=""
LABEL org.opencontainers.image.source=$SOURCE_URL \
      org.opencontainers.image.revision=$GIT_SHA \
      org.opencontainers.image.licenses="AGPL-3.0-or-later"
USER 1001:1001
# drizzle-kit directly: corepack's pnpm lives under root's home. A destructive push asks for
# confirmation and would wait forever without a terminal, so it exits non-zero after 300 s.
CMD ["timeout", "300", "node_modules/.bin/drizzle-kit", "push"]

# ---------------------------------------------------------------------------
# Runner — copy only the standalone server + static assets. Non-root.
# Starts from Node itself: no corepack, no libc6-compat. Keep this stage last.
# ---------------------------------------------------------------------------
FROM node:26.13.1-alpine@sha256:6bd9ab43c0ec0190ca7b2d193906cb8b7edf6e7f4afa43ddeccd6452710bffb5 AS runner
WORKDIR /app
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000 \
    HOSTNAME=0.0.0.0

RUN addgroup --system --gid 1001 nodejs \
    && adduser --system --uid 1001 --ingroup nodejs nextjs

# Standalone output (monorepo: outputFileTracingRoot=repo root) mirrors the
# workspace layout — server entry lives at apps/web/server.js.
COPY --from=builder --chown=nextjs:nodejs /app/apps/web/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/apps/web/.next/static ./apps/web/.next/static
COPY --from=builder --chown=nextjs:nodejs /app/apps/web/public ./apps/web/public

# Build identity: the commit this image was built from (CI passes `GIT_SHA=${{ github.sha }}`).
# Runtime-only (read by /api/health as `commit`, apps/web/lib/build-info.ts), so it is declared
# here, after the COPYs, and never invalidates the builder's cached layers. Unset → empty → null.
ARG GIT_SHA=""
ARG SOURCE_URL=""
ENV GIT_SHA=$GIT_SHA
LABEL org.opencontainers.image.source=$SOURCE_URL \
      org.opencontainers.image.revision=$GIT_SHA \
      org.opencontainers.image.licenses="AGPL-3.0-or-later"

USER 1001:1001
EXPOSE 3000
CMD ["node", "apps/web/server.js"]
