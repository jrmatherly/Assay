# Pocket ID Group Roles and Follow-ups Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Status:** Finished 2026-12-11. Tasks 1 to 9 landed on `develop` (`3d64c2c`..`eef7231`), with two review fixes (`c01a7cb`, `cf8bf91`) and the admin page change to `user` (`e99a6e8`). Released in Assay v0.3.31 (signed tag on `eef7231`, CI 48707476119 green, release 48708930822), live 04:01 UTC 2026-12-11. Written 2026-12-11, reviewed twice (Fable, medium; then Opus, high; see "Review record").

**Goal:** Each Pocket ID user's Assay role (`users.role`: `user`, `recruiter`, `admin`) comes from their Pocket ID groups, re-read at every Pocket ID sign-in, and a Pocket ID user's session ends a fixed time after sign-in so a group removal takes effect. Four small follow-ups ship in the same release (v0.3.31).

**Architecture:** A pure function maps the ID token's `groups` claim to a role. better-auth `databaseHooks.account.create.after` / `update.after` apply it whenever a `pocket-id` account row is written, which happens on every Pocket ID sign-in, new or returning, and on account linking. `role` becomes a better-auth user field with `input: false`, so no request body or provider profile can set it. Session hooks cap a Pocket ID user's session at a fixed age. The admin page's role change answers 409 for users whose role comes from Pocket ID.

**Tech Stack:** better-auth 1.7.29 (`genericOAuth`, `databaseHooks`), Drizzle/Postgres, Jest (ts-jest), Playwright, Tailwind 4.1.

**Spec:** No separate spec. Requirements are the owner's decisions of 2026-12-11 (below) and the research in "Background". This supersedes the "group roles out of scope" lines in `docs/superpowers/specs/completed/2026-12-04-public-deployment.md` (`:68`, `:284`).

## Owner's decisions (2026-12-11)

1. Roles come from Pocket ID groups, not from Assay's admin page ("From Pocket ID groups").
2. Group names: `assay_admins` → admin, `assay_recruiters` → recruiter. `assay_users` stays the sign-in gate (it is the only group on the Assay OIDC client's allowed groups; the owner is in `assay_users` and `assay_admins`).
3. Revocation: cap a Pocket ID user's session age ("Cap session age"), so removal from a group takes effect within the cap.
4. The four follow-ups ship in the same release ("Same release").
5. Added during execution: the admin page may lower a Pocket ID user's role to `user`, as an immediate revocation; raising stays refused with 409 (owner's yes after the second code review).

## Background (verified 2026-12-11)

- Production Pocket ID is v2.19.3 at `https://auth.matherly.net`. Its discovery lists scope `groups` and claim `groups`. With scope `groups`, the ID token and userinfo carry `groups`: an array of group `name`s; a user in no group gets `[]`. No client setting turns it on (home-cluster read the Pocket ID DB; source `backend/internal/oidc/claims_service.go`).
- better-auth's `fetchUserInfo` returns the verified ID token's claims as the profile (`node_modules/better-auth/dist/plugins/generic-oauth/index.mjs:77-99`). `mapProfileToUser` and `overrideUserInfo` cannot write `role` (provider profile fields with `input: false` are dropped, `dist/db/schema.mjs:120-131`). The account hooks fire on every Pocket ID sign-in with the row's fresh `idToken`. Prototype (memory adapter, signed ID token, real callback): hook gives `["assay_admins"]` → admin, `["assay_recruiters","other"]` → recruiter, claim absent → unchanged, `[]` → user; `role` in a sign-up or update-user body → 400 `FIELD_NOT_ALLOWED`. Task 2's test replaces the scratch prototype.
- Roles are read from the DB on every request (`apps/web/lib/auth-roles.ts`), not from the session cookie, so a role change applies on the next request.
- Sessions: 7-day `expiresIn`, refreshed when older than `updateAge` (1 day) (`dist/api/routes/session.mjs:180-185`). Guest (anonymous) users keep their account only through their session, so the cap must not apply to them.

## Global Constraints

- pnpm only. No new dependency (jose 6.2.19 is already hoisted for tests).
- No DB schema change: `users.role` exists (`packages/db/src/schema/users.ts:46`, default `'user'`).
- Feature off unless configured: with `POCKET_ID_ADMIN_GROUPS` and `POCKET_ID_RECRUITER_GROUPS` both unset, scopes stay `openid profile email`, no role is written, no session is capped.
- Env names: `POCKET_ID_ADMIN_GROUPS`, `POCKET_ID_RECRUITER_GROUPS` (comma-separated, exact match on group `name`), `POCKET_ID_SESSION_MAX_HOURS` (default `24` when role groups are set).
- Precedence: admin, then recruiter, then user.
- Match the surrounding style; do not run Prettier over whole files. Repo-relative paths only in commits and docs.

## Review Focus

1. **Claim missing** (scope not consented, a Pocket ID claim policy drops it, value not an array): role unchanged, one warning log line without the email. Test in Task 1 and Task 2.
2. **Group renamed in Pocket ID** so nothing matches: the user becomes `user`. That is the intended fail-safe; the docs say so. Test in Task 1 (`["assay_admin"]` typo → user).
3. **A guest or email/password user** never gets a role from this path and never has a capped session, unless they also have a `pocket-id` account. Test in Task 3 (anonymous session keeps 7 days).
4. **Owner locked out by rollout order:** enabling the env before the owner is in `assay_admins` demotes them at sign-in. Task 10's rollout puts the group membership check first.
5. **Admin page on a Pocket ID user:** the role select must not silently revert at the next sign-in. Task 4's 409 test.

---

### Task 1: Group-to-role mapping

**Files:**
- Create: `packages/auth/src/pocket-id-role.ts`
- Modify: `packages/auth/package.json` `exports` (add `"./pocket-id-role": "./src/pocket-id-role.ts"`, so `apps/web` can import it without loading better-auth), `turbo.json` `globalEnv` (the three keys: lint's `turbo/no-undeclared-env-vars` fails on an unlisted `process.env` read)
- Test: `packages/auth/src/pocket-id-role.test.ts`

**Interfaces:**
- Produces: `type PocketIdRoleGroups = { admin: string[]; recruiter: string[] }`; `getPocketIdRoleGroups(env?: Record<string, string | undefined>): PocketIdRoleGroups | null` (null when both env vars are unset or blank); `roleFromGroups(groups: unknown, map: PocketIdRoleGroups): UserRole | null` (null means "claim absent or malformed: leave the role alone"); `getPocketIdSessionMaxHours(env?): number` (default 24, rejects non-positive or non-numeric by falling back to 24).

- [ ] **Step 1: Write the failing tests** — `roleFromGroups`: `undefined` → null; `"assay_admins"` (string, not array) → null; `[]` → `"user"`; `["assay_admins"]` → `"admin"`; `["assay_recruiters","other"]` → `"recruiter"`; `["assay_recruiters","assay_admins"]` → `"admin"`; `["assay_admin"]` → `"user"`; `[1, null, "assay_admins"]` → `"admin"`. `getPocketIdRoleGroups`: both unset → null; `" assay_admins , x "` trims to `["assay_admins","x"]`; only recruiter set → `{ admin: [], recruiter: [...] }`. `getPocketIdSessionMaxHours`: unset → 24, `"8"` → 8, `"0"`/`"abc"` → 24.
- [ ] **Step 2: Run** `pnpm test --testPathPatterns pocket-id-role` — expect FAIL (module missing).
- [ ] **Step 3: Implement** in `pocket-id-role.ts`, importing `UserRole` from `@ever-hust/db/schema`.
- [ ] **Step 4: Run** the same command — expect PASS.
- [ ] **Step 5: Commit** `feat(auth): map Pocket ID groups to an Assay role`.

### Task 2: Apply the role at every Pocket ID sign-in

**Files:**
- Modify: `packages/auth/src/providers.ts:40-60` (scopes), `packages/auth/src/user-fields.ts` (role field), `packages/auth/src/index.ts` (`databaseHooks.account`)
- Test: `packages/auth/src/auth-options.test.ts`, `packages/auth/src/user-fields.test.ts`

**Interfaces:**
- Consumes: Task 1's `getPocketIdRoleGroups`, `roleFromGroups`.
- Produces: `getPocketIdConfig` adds `"groups"` to `scopes` when `getPocketIdRoleGroups(env)` is non-null; user field `role: { type: "string", required: false, input: false }` (no `defaultValue`, so the DB default `'user'` applies on create).

- [ ] **Step 1: Write the failing tests.**
  - `user-fields.test.ts`: `role` is present with `input: false`.
  - `auth-options.test.ts` (existing real-better-auth harness through `loadAuth`): its discovery document (`auth-options.test.ts:19-20`) gains a token endpoint returning an RS256 ID token and a `jwks_uri`, at the paths that document names. Sign with `node:crypto` (`generateKeyPairSync("rsa")`, `createSign("RSA-SHA256")`, `publicKey.export({ format: "jwk" })`): jose is ESM-only and no package declares it, so it fails under CJS Jest. The token carries the authorize URL's `nonce`, the issuer as `iss` and the client id as `aud`; drive `sign-in/social` then `/callback/pocket-id`, then read the user through `(await auth.$context).internalAdapter`. Cases, one user signing in four times: groups `["assay_admins"]` → role `admin`; `["assay_recruiters"]` → `recruiter`; claim absent → stays `recruiter`; `[]` → `user`. Also: env unset → authorize URL scope is `openid profile email` and the hook writes no role (the memory adapter has no column default, so assert `role` is `undefined`, not `"user"`; Postgres applies `'user'`, `@better-auth/core/dist/db/adapter/factory.mjs:116`); env set → scope includes `groups`. And `POST /update-user` with `{ role: "admin" }` → 400.
- [ ] **Step 2: Run** `pnpm test --selectProjects auth` — expect the new cases to FAIL. (The `auth` project maps `better-auth/api` to `packages/auth/src/test-stubs/better-auth-api.ts`; the real-instance tests go through `loadAuth` as `auth-options.test.ts` already does.)
- [ ] **Step 3: Implement.** In `index.ts`, add `databaseHooks.account.create.after` and `update.after` sharing one function: if `account.providerId === POCKET_ID_PROVIDER_ID`, the role map is set, and `account.idToken` is a string, decode the payload (base64url segment 2, `JSON.parse`; the token was already verified by `genericOAuth`), compute `roleFromGroups(payload.groups, map)`, and when non-null call `ctx.context.internalAdapter.updateUser(account.userId, { role })`. Null → `console.warn("[auth] Pocket ID sign-in without a groups claim; role unchanged")`. Let a thrown error propagate. On a first sign-in the hook runs after the user and account rows commit, so the rows stay with role `user` and the answer is `unable to create user`, with no session; on a returning sign-in no session is issued either. The hook's `ctx` can be null (`tryGetCurrentAuthEndpointContext()`): use `ctx?.context.internalAdapter` and fall back to `(await auth.$context).internalAdapter`. Log each role change as `[auth] role <old> -> <new> for user <id>` (id only, never the email).
- [ ] **Step 4: Run** the tests — expect PASS. Then `pnpm --filter @ever-hust/auth check-types` (or `pnpm check-types`).
- [ ] **Step 5:** Rule line in `auth-guests.md`: with `role` a better-auth field it appears in `session.user` and the 5-minute cookie cache, so code reads a role only through `getUserRole` (`apps/web/lib/auth-roles.ts`).
- [ ] **Step 6: Commit** `feat(auth): take a Pocket ID user's role from their groups at each sign-in`.

### Task 3: Cap a Pocket ID user's session age, and drop the role outside Pocket ID

**Files:**
- Modify: `packages/auth/src/index.ts` (`databaseHooks.session`, `databaseHooks.account.delete`)
- Test: `packages/auth/src/auth-options.test.ts`

**Interfaces:**
- Consumes: Task 1's `getPocketIdSessionMaxHours`, `getPocketIdRoleGroups`.

How the hooks work in better-auth 1.7.29 (read 2026-12-11, `dist/db/with-hooks.mjs`, `dist/api/routes/session.mjs:180-201`):
- `session.create.before` gets the whole session and may return `{ data: { ...session, expiresAt } }`.
- `session.update.before` gets only the changed fields (`{ expiresAt, updatedAt }` on a refresh). `ctx.context.session` is set just before the refresh, so `userId` and `createdAt` come from there. `/update-session` and other callers update without `expiresAt`: act only when `data.expiresAt` is present. When `ctx.context.session` is missing, leave `data` unchanged (no 1.7.29 caller reaches that case, and clamping there could cap a guest). Verified: on `/get-session` the hook sees `expiresAt,updatedAt` and `ctx.context.session` with the user and `createdAt`. Order (verified): `account.create.after` / `update.after` run before `session.create.before`, so Task 2 and this task do not race.
- A capped session always passes `shouldBeUpdated` (`session.mjs:182`: `expiresAt − 7d + 1d` is in the past), so every uncached `get-session` writes the session, about once per 5 minutes per active user. Accepted.

A role from Pocket ID must not outlive Pocket ID (decision 3): a user with a second sign-in method could sign in that way after the cap and keep `admin`, or unlink Pocket ID (`POST /unlink-account`, `dist/api/routes/account.mjs:274`) and keep it with no cap.

- [ ] **Step 1: Write the failing tests** (no fake timers or back-dating: call `get-session?disableCookieCache=true`, or the cookie cache answers and the hook never runs):
  - A Pocket ID sign-in with role groups set gives `expiresAt` ≤ now + cap.
  - A refresh through `get-session?disableCookieCache=true` leaves `expiresAt` ≤ `createdAt` + cap.
  - An anonymous sign-in keeps 7 days. With role groups unset, a Pocket ID session keeps 7 days.
  - A user with a `pocket-id` account and role `admin` who signs in by email and password ends with role `user` (the next Pocket ID sign-in restores it).
  - Unlinking the `pocket-id` account sets the role to `user`.
  - `isPocketIdCallback`: `{ path: "/callback/:id", params: { id: "pocket-id" } }` → true; `{ path: "/callback/:id", params: { id: "github" } }` → false (every OAuth callback shares the path); `{ path: "/sign-in/email" }` → false; `null` → false.
  - A replayed unexpired Pocket ID ID token at `POST /sign-in/social` (`{ provider: "pocket-id", idToken }`) gives a capped session with role `user`.
- [ ] **Step 2: Run** `pnpm test --selectProjects auth` — expect FAIL.
- [ ] **Step 3: Implement:**
  - `session.create.before`: when role groups are set and the user has a `pocket-id` account, cap `expiresAt` at now + cap. If the request is not the Pocket ID callback, also set the user's role to `user`. Export `isPocketIdCallback(ctx): boolean` = `ctx?.path === "/callback/:id" && ctx.params?.id === POCKET_ID_PROVIDER_ID` (a null `ctx` is not the callback).
  - `session.update.before`: clamp as described above.
  - `account.delete.after` for `pocket-id`: set the role to `user`.
- [ ] **Step 4: Run** — expect PASS. **Commit** `feat(auth): end a Pocket ID user's session a fixed time after sign-in`.

Known limit, documented in Task 5: `sign-in/social` accepts a client-sent Pocket ID `idToken` (`dist/api/routes/sign-in.mjs:155-190`, signature and expiry checked), and `/get-access-token` returns the user's own token. A removed user can replay an unexpired token for one more capped session, but with role `user`: the account hook applies the token's groups, then `session.create.before` sees `/sign-in/social`, not the callback, and demotes (tested above).

### Task 4: The admin page cannot set a Pocket ID user's role

**Files:**
- Create: `apps/web/lib/role-source.ts`
- Modify: `apps/web/app/api/admin/users/[userId]/role/route.ts`, `apps/web/app/(admin)/admin/users/page.tsx` (only if `apiMutate`'s toast does not already show the 409's error text)
- Test: `apps/web/lib/__tests__/role-source.test.ts` and `apps/web/lib/__tests__/admin-user-role-route.test.ts` (route tests live in `web-lib`, as `org-member-route.test.ts` and `route-page-parsing.test.ts` do, mocking `requireRole`). No E2E case: `tests/e2e/authed/admin.authed.spec.ts:6` keeps that spec read-only.

**Interfaces:**
- Produces: `roleComesFromPocketId(hasPocketIdAccount: boolean, env?: Record<string, string | undefined>): boolean` (true when Task 1's `getPocketIdRoleGroups(env)`, imported from `@ever-hust/auth/pocket-id-role`, is non-null and the user has a `pocket-id` account). The route queries `accounts` for `provider_id = 'pocket-id'` and calls it.

- [ ] **Step 1: Failing test** of `roleComesFromPocketId`: env set + account → true; env set, no account → false; env unset + account → false. The route then: with role groups set and the target user having a `pocket-id` account, PATCH answers 409 `{ error: "This user's role comes from Pocket ID groups" }` and the row is unchanged; target without a `pocket-id` account → 200 as today; env unset → 200 as today.
The route test covers the three cases: 409 and the row unchanged; 200 without a `pocket-id` account; 200 with the env unset.
- [ ] **Step 2: Run** `pnpm test --selectProjects web-lib --testPathPatterns "role-source|admin-user-role"` — FAIL. **Step 3: Implement** with `apiError`. **Step 4: Run** — PASS.
- [ ] **Step 5: Commit** `feat(admin): leave a Pocket ID user's role to their groups`.

### Task 5: Docs, env and rules for group roles

**Files:**
- Modify (all required by `.claude/rules/env-startup.md:14` for a new env key):
  - `docs/internal/SELF_HOSTING.md` (Pocket ID section `:212-242`): the `groups` scope; reverse "Assay reads no role and no `groups` claim"; the three env keys in the table; the absent-versus-empty rule; the session cap; the role dropping to `user` on any non-Pocket ID session (other sign-in methods, `/change-password` with revoke-other-sessions, `/verify-email` auto sign-in) and on unlinking; a replayed ID token gives one more capped session with role `user` (Task 3); a non-Pocket ID session that gains a role through `linkSocial` is clamped only at its next refresh, up to `updateAge` (1 day) later, so a cap under 24 h is not enforced on those sessions; the rollout order.
  - `apps/web/.env.example` (three keys, commented). (`turbo.json` `globalEnv` is in Task 1.)
  - `apps/docs/src/content/docs/self-hosting.mdx:56,79-81` (Pocket ID keys and setup) and `apps/docs/src/lib/services.ts` (the `pocket-id` data sentence: Assay now receives group names).
  - `apps/web/lib/startup-checks.ts` with its test, per `env-startup.md:36`: warn when role groups are set without Pocket ID configured; when role groups are set but `POCKET_ID_ADMIN_GROUPS` is empty (no Pocket ID user can be admin, and Task 4's 409 removes the admin page as a way back); and when `POCKET_ID_SESSION_MAX_HOURS` is set but invalid (instead of a silent fallback to 24).
  - `.claude/rules/auth-guests.md` (Pocket ID bullet: the hook, `input: false`, the cap, the role drop, the 409, tests), `.claude/rules/api-routes.md:21` (the 409 on the role route), `.claude/rules/env-startup.md` (the three keys).
  - `docs/upstream-review/deviations.md`: a new row (role from Pocket ID groups; session cap; 409).
- Not in this repo: the washplant workspace's `assay.env.example`. Tell the washplant coordinator the three keys after the release.

- [ ] **Step 1:** Write the startup-check tests (fail first), then the checks, then the docs. **Step 2:** `pnpm test --testPathPatterns "repo-docs|startup-checks"` — PASS. **Step 3: Commit** `docs: Pocket ID group roles and the session cap`.

### Task 6: Fix the flaky phone top bar test

**Files:** Modify `tests/e2e/authed/mobile-top-bar.authed.spec.ts:148-153`, `.claude/rules/e2e-tests.md:10`.

Cause (verified 2026-12-11): in a production build the URL and title land before the next frame, so `staleFrames` reads the samples before any frame at the new path. Failed 1 of 40 against `next start`; 0 of 60 against `next dev`. CI runs 48656200939 and 48687577598 both flaked at `:151`.

- [ ] **Step 1:** In `staleFrames`, define `const read = () => page.evaluate(() => (window as unknown as { titleSamples: string[][] }).titleSamples);`. Before the assertions, `await expect.poll(async () => (await read()).some(([p]) => p === path)).toBe(true)`, then read once and assert as now.
- [ ] **Step 2:** `pnpm build`, then `CI=1 mise x conda:postgresql@18.7 -- scripts/e2e-local.sh tests/e2e/authed/mobile-top-bar.authed.spec.ts --repeat-each=40 --retries=0` — expect 0 failures.
- [ ] **Step 3:** Rule line: a flake that shows only in CI is reproduced against a production build (`pnpm build`, then `CI=1 …e2e-local.sh … --retries=0`).
- [ ] **Step 4: Commit** `test(e2e): wait for a frame at the new path before reading the top bar's samples`.

### Task 7: Type-check the E2E tests

**Files:** Create `tests/e2e/tsconfig.json`; modify root `package.json:9` (`check-types`), `tests/e2e/authed/chat-slide-over.authed.spec.ts:2`, `.claude/rules/e2e-tests.md`.

Measured 2026-12-11: 2 errors today, one cause (`Page` imported from `../helpers/rate-limit`, which does not export it).

- [ ] **Step 1:** `tests/e2e/tsconfig.json`: extends `../../packages/typescript-config/base.json`; `module: "ESNext"`, `moduleResolution: "Bundler"`, `noEmit: true`, `types: ["node"]`; include `**/*.ts` and `../../playwright.config.ts`.
- [ ] **Step 2:** Run `pnpm exec tsc -p tests/e2e` — expect exactly the two `chat-slide-over` errors.
- [ ] **Step 3:** Fix the import: `import type { Page } from "@playwright/test"`. Re-run — 0 errors.
- [ ] **Step 4:** Root `check-types`: `turbo run check-types && tsc -p tests/e2e`. Run `pnpm check-types` — PASS. Rule line in `e2e-tests.md`.
- [ ] **Step 5: Commit** `test(e2e): type-check the E2E specs in check-types`.

### Task 8: Job panel on short landscape screens

**Files:** Modify `apps/web/components/canvas/job-detail-panel.tsx:168,172,371`, `tests/e2e/authed/job-detail-panel.authed.spec.ts` (viewport loop), `.claude/rules/web-ui.md:54`, the panel's deviations row.

Measured 2026-12-11: at 667×375, 844×390 and 932×430 the tab panel shows 35–84 px of 188–215 px and the last item is unreachable.

- [ ] **Step 1: Failing test:** add `{ width: 667, height: 375 }` to the phone viewport loop (the existing case wheels to the end and checks the close button and the last block); run the spec — the new case FAILS.
- [ ] **Step 2:** Keep the phone layout on short screens from `sm` up: `:172` `sm:contents` → `sm:[@media(height>500px)]:contents`; `:371` prefix `sm:max-h-[50vh]` and `sm:overflow-y-auto` with `[@media(height>500px)]:`; `:168` add `[@media(height<=500px)]:[&>button]:bg-background [@media(height<=500px)]:[&>button]:opacity-100`.
- [ ] **Step 3:** Run the spec — all cases PASS; measure 640, 700 and 1280 px wide at normal heights unchanged.
- [ ] **Step 4:** Rule and deviations text. **Commit** `fix(web): keep the job panel scrollable on short landscape screens`.

### Task 9: Card previews drop SVG, style and script contents

**Files:** Modify `apps/web/lib/text-blocks.ts` (`previewText`), `apps/web/lib/__tests__/text-blocks.test.ts`, `.claude/rules/web-ui.md` (the `previewText` bullet).

Verified 2026-12-11: `previewText('<svg><title>Company logo</title><path d="M12 0"/></svg> ACME hires.')` returns the raw `<title>…<path …/>` markup; `<style>` and `<script>` contents show as text.

- [ ] **Step 1: Failing tests:** svg with title/path → `"ACME hires."`; `<style>.a{}</style> Hi` → `"Hi"`; `<script>x=1</script> Apply` → `"Apply"`; `<noscript>…</noscript>` and `<template>…</template>` dropped; self-closing `<svg/> text` keeps `text`; an unclosed element drops to the end; a 3,000-char `<svg>…</svg>` then `ACME hires.` → `"ACME hires."`; nested `<svg><svg>…</svg>LEAK</svg>` leaves `LEAK` (accepted; say so in the rule bullet); `List<String>`, `<3` and `<svgfoo>` unchanged.
- [ ] **Step 2: Implement** before the `.slice(0, PREVIEW_CHARS)` (`text-blocks.ts:60`; the regex is linear, 1.5–3.2 ms on 1 MB adversarial input, so it can run on the whole description, and an SVG longer than the cap no longer empties the preview): `const NON_TEXT = /<(svg|style|script|noscript|template)(?=[\s/>])[^<>]*(?<!\/)>[\s\S]*?(?:<\/\1\s*>|$)/gi;` replaced with a space. Time the worst case (200 unclosed `<svg>`) in the test file's existing timing style, if it has one.
- [ ] **Step 3:** Run — PASS. **Commit** `fix(web): drop SVG, style and script contents from job card previews`.
- Cross-repo note, not a task here: descriptions Trommel converts already arrive with these contents as text (its turndown keeps them). Tell the Trommel coordinator: `turndownService.remove(['script','style','svg','noscript','template'])` in `packages/common/src/converters/description-converter.ts`.

### Task 10: Review, release and rollout

- [ ] **Step 1:** Local checks: `pnpm lint`, `pnpm check-types`, `pnpm test`, whole local E2E (`scripts/e2e-local.sh`). Whole-change review on a different model; fix confirmed findings.
- [ ] **Step 2:** Owner's yes to push; CI green incl. E2E on the last commit; owner's yes to tag. Tag by SHA the last commit with a green push-started run (`gh run list --workflow ci.yml --event push --commit <sha>`; `git tag -s v0.3.31 <sha>`), never a docs-only commit after it (no CI run). Release green.
- [ ] **Step 3: Rollout, in this order.** (a) Confirm in Pocket ID that the owner is in `assay_admins` (done 2026-12-11), and have home-cluster run `select id, role from users where role <> 'user'` on production (ids only, no emails in messages): put each such user who has a `pocket-id` account in the matching group first, or their role drops to `user` at their next sign-in. Users without a `pocket-id` account keep their admin-page roles (intended: decision 1 covers Pocket ID users). (b) Deploy request to home-cluster with the three env values: `POCKET_ID_ADMIN_GROUPS=assay_admins`, `POCKET_ID_RECRUITER_GROUPS=assay_recruiters`, `POCKET_ID_SESSION_MAX_HOURS=24`. (c) The owner signs out of Assay and signs in through Pocket ID, accepting the new `groups` consent if asked. (d) Check `/api/admin/stats` answers 200 and `/admin/analytics` loads, including the user growth and AI usage charts (never checked live with an admin). (e) Check a fresh session's `expires_at` is about 24 h after sign-in. Every existing Pocket ID session older than the cap ends at its first refresh after the deploy: expected, and everyone signs in once.
- [ ] **Step 4:** News to Trommel (the turndown note) and washplant (the three env keys for `assay.env.example`). Mark this plan Finished and move it to `plans/completed/` in a docs commit after the tag (not tagged).

## Review record

Reviewed 2026-12-11 by Fable (medium), read-only against the code and better-auth 1.7.29: 0 Critical, 5 Important, 8 Minor. The key claims were checked here (package exports, `/unlink-account` not disabled, jose ESM-only, `check-types` at `package.json:9`, `web-lib` route tests). Applied:
- I1: a role from Pocket ID dropped on a non-Pocket ID sign-in and on unlinking (Task 3).
- I2: hook mechanics, the `disableCookieCache` test, the refresh write cost and the rollout session end (Tasks 3 and 10).
- I3: check every non-`user` role before rollout (Task 10).
- I4: a route test in `web-lib`, the package export (Tasks 1 and 4).
- I5: the docs site, `services.ts`, startup checks and `api-routes.md` (Task 5).
- M1 to M7: test signing with `node:crypto`, the memory adapter's `undefined` role, the replay limit, a rule line on `session.user.role`, the fail-closed wording, the null `ctx`, the corrected references.
- Not applied: M8 (LinkedIn's `input: false` fields are dropped at sign-in). It is out of scope, recorded here.

Second review 2026-12-11 by Opus (high), read-only with scratch prototypes: 0 Critical, 4 Important, 8 Minor. Checked here: the callback path is `/callback/:id` for every OAuth provider (`dist/api/routes/callback.mjs:24`) with `params.id` naming it, measured hook order and refresh-hook data, `text-blocks.ts:60` slices before cleaning, and lint's `turbo/no-undeclared-env-vars`. Applied:
- I1: `isPocketIdCallback` checks `params.id`, with tests.
- I2: a replayed token gives role `user`; the docs line and a test.
- I3: a startup warning when admin groups are empty.
- I4: clean before the cap, with a long-SVG test.
- M1 to M8: no clamp without a session; the `linkSocial` refresh gap; Review Focus 3; the other demoting paths; rollout (a) scope; nested SVG accepted; tag by SHA; `globalEnv` in Task 1.

Confirmed correct by that review: hook order, refresh-hook data, anonymous linking cannot carry a role, the role field's DB default, the `$context` self-reference types, Task 7's tsconfig (exactly the two errors), Task 8's variants compile in Tailwind 4.1.18, and Task 9's regex is linear.
