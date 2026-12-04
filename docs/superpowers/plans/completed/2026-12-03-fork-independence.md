# Fork Independence Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Remove every dependency on upstream's infrastructure from this fork, so it tests, releases an image and runs against hosted or self-hosted services of the owner's choosing.

**Architecture:** Configuration replaces hard-coded hosts and ids (the jobs API URL, the Supabase origin, the Trigger.dev project). Five workflows in the owner's house style replace upstream's fifteen, and none names the repository. One guard test, `fork-independence.test.ts`, reads the tree and fails if a later upstream port brings any of it back.

**Tech Stack:** TypeScript 5.9, Next.js 16.4, Jest with ts-jest, GitHub Actions, Docker BuildKit, drizzle-kit 0.31, pnpm 10, Node 26.13.1.

**Spec:** `docs/superpowers/specs/completed/2026-12-03-fork-independence.md`. Decision ids (D1 to D11) below refer to it.

## Global Constraints

- Prefix every `pnpm` command with `mise exec node@26.13.1 --`. The shell default is Node 24 and the repo needs 26.
- Jest flags go straight after `pnpm test`: `pnpm test --testPathPatterns fork-independence`, `pnpm test --selectProjects web-lib`. With a `--` in between Jest finds no tests.
- Run the whole suite as `TZ=UTC mise exec node@26.13.1 -- pnpm test`. Four tests in `format-date.test.ts` fail in local time and are not part of this work.
- pnpm only. Never run `npm install` or `yarn`. Do not run `pnpm format`. Match the style around each edit.
- Do not read or edit any `.env` file. `apps/web/.env.example` is the one exception.
- Do not edit `packages/email/src/send.ts`, `send.test.ts`, `packages/triggers/src/work/job-alerts.ts` or `follow-up-nudges.ts`.
- Node stays `26.13.1` in every Dockerfile stage and in `ci.yml`. `toolchain-versions.test.ts` fails otherwise. Every Dockerfile stage that starts from Node keeps the form `FROM node:26.13.1-…`.
- Leave `.deploy/k8s/` and `.deploy/docs/` untouched (spec D2).
- The repository is `jrmatherly/Assay`, this clone's `origin` (spec D1). No workflow names it or its owner: workflows use `github.repository`. Never push. The first push is the owner's call, and it must not happen before Task 10 has landed: until Task 6 `ci.yml` still calls an upstream action, and until Task 8 `trigger-deploy.yml` still fires on a push to `main`.
- With both `origin` and `upstream` present, `gh` can resolve to upstream. Pass `--repo jrmatherly/Assay` to any `gh` command.
- Nothing is renamed (spec D9). The fork's name is Assay, and the code keeps "Hust", `hust.so` and `@ever-hust/*` until the owner starts the rename.
- Before editing a file, read the rule file `AGENTS.md` maps it to under `.claude/rules/` (`env-startup.md` for startup checks and `NEXT_PUBLIC_*` reads, `auth-guests.md` for `apps/web/proxy.ts`, `unit-tests.md` for tests and toolchain pins, `database.md` for `packages/db`).
- Commit only if the owner said to commit when starting this plan. Commits go on `develop`, one per task, with the message each task gives. Never push.
- Action commits in this plan were listed with `git ls-remote --tags` on 2026-12-03. Before pinning one, list its tags again and use the newest stable release and its commit. For an annotated tag, the peeled `^{}` line is the commit. Never take a version or commit from memory.

| Action | Release | Commit |
| --- | --- | --- |
| `actions/checkout` | v7.0.1 | `3d3c42e5aac5ba805825da76410c181273ba90b1` |
| `actions/setup-node` | v7.2.0 | `8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce` |
| `pnpm/action-setup` | v6.1.1 | `73e46992e05b19abd31f2f3c20e0e7370d762115` |
| `actions/upload-artifact` | v7.0.2 | `cf430e030ddbb5b0abf93d22962f4752f3646cd9` |
| `docker/setup-buildx-action` | v4.4.1 | `f87e5991a6d7451dcb8d9637bfbc97413f497069` |
| `docker/login-action` | v4.8.0 | `8aa5831fb8d48d8f76594c7ddde61ae58019f550` |
| `docker/build-push-action` | v7.4.0 | `c3c9e263c25d99ce0380d002d59b67737d91b0dc` |
| `anthropics/claude-code-action` | v1.0.293 | `79726e053e92242dd7646f03bbe761ca2a2a6aa6` |

## Review Focus

1. `EVER_JOBS_API_URL` is blank or only whitespace (a copied `.env.example`). Expected: the same failure as unset, and no request to a relative URL such as `/api/jobs/search`. Test in Task 1.
2. `NEXT_PUBLIC_SUPABASE_URL` holds something that is not a clean origin: a path, a trailing slash, a space, a semicolon, or `javascript:`. Expected: only the parsed origin of an `http` or `https` URL ever reaches the security policy, and anything else adds nothing. A raw value must never be concatenated into the header. Test in Task 2.
3. A tag that is not a plain release (`v1.2`, `v1.2.3-rc1`, `1.2.3`) is pushed, or the workflow is run by hand from a branch. Expected: no image is published. Task 7 tests the script that decides it, by running it.
4. A pull request changes only `AGENTS.md` or only a workflow file. Expected: the full CI runs, because tests read those files. A pull request that changes only `docs/superpowers/` runs nothing heavy and still reports the required check as passed. Task 6 tests the two scripts that decide it, by running them.
5. A release is tagged before `NEXT_PUBLIC_APP_URL` is set as a repository variable. Expected: the workflow fails with a message naming the variable, before any build minute is spent. Task 7 tests the script that decides it, by running it.

## File Structure

| File | Responsibility |
| --- | --- |
| `apps/web/lib/__tests__/fork-independence.test.ts` (new) | The guard. Reads source, workflows and the Dockerfile as text. Each task adds its block. |
| `packages/jobs-api/src/index.ts` (modify) | No default host. Fail fast when the URL is unset. |
| `apps/web/lib/supabase-hosts.ts` (new) | Turn the configured Supabase URL into `connect-src` sources. No imports. |
| `apps/web/proxy.ts` (modify) | Use `supabase-hosts.ts`. |
| `.github/scripts/classify-changes.sh`, `required-checks.sh`, `check-release.sh` (new) | The three decisions the workflows make, as scripts a test can run. |
| `trigger.config.ts` (modify) | Project id from the environment. |
| `.deploy/web/Dockerfile` (modify) | Numeric user, digest pin, lean runtime stage, `migrate` stage, labels. |
| `.github/workflows/ci.yml`, `claude.yml`, `claude-code-review.yml` (modify), `release-image.yml` (new), `trigger-deploy.yml` (rewrite) | The five workflows of spec D2. |
| `docs/internal/SELF_HOSTING.md` (new), `docs/upstream-review/deviations.md` (modify) | What a deployer needs, and the decision record. |

---

### Task 1: The jobs API host has no default

**Files:**
- Modify: `packages/jobs-api/src/index.ts:52` (the `API_URL` constant), `:216` (the constructor), `:305`, `:381`, `:486` (the three places that build a URL)
- Create: `packages/jobs-api/src/base-url.test.ts`
- Create: `apps/web/lib/__tests__/fork-independence.test.ts`
- Modify: `apps/web/lib/startup-checks.ts` (`OPTIONAL_ENV_VARS`, and a new check beside `validateEmailProvider`), `apps/web/lib/__tests__/startup-checks.test.ts`
- Modify: `apps/web/.env.example:148-149` (and the section title three lines above)

**Interfaces:**
- Produces: `export const EVER_JOBS_URL_UNSET = "EVER_JOBS_API_URL is not set. Job sync needs the URL of an Ever Jobs API."` from `packages/jobs-api/src/index.ts`. The error class (exported as `EverJobsApiError`) is unchanged.
- Produces: in the guard file, `const ROOT` (the repository root), `read(rel: string): string` and `sourceFiles(dir: string): string[]` (tracked `.ts` and `.tsx` files under `dir`, skipping `node_modules`, `.next`, and any file matching `/\.test\.tsx?$/` or under `__tests__/`). Later tasks reuse all three.

- [ ] **Step 1: Write the failing client tests** in `base-url.test.ts`. Each test stubs `global.fetch` with a `jest.fn()` and restores it.

```ts
const cases: [string, string | undefined][] = [["unset", undefined], ["blank", ""], ["whitespace", "   "]];
it.each(cases)("with the URL %s, search rejects before any request", async (_label, value) => {
  // set or delete process.env.EVER_JOBS_API_URL to `value`, jest.resetModules(), import ./index fresh
  const client = new EverJobsClient();
  await expect(client.searchJobs({ searchTerm: "x" })).rejects.toThrow(EVER_JOBS_URL_UNSET);
  expect(global.fetch).not.toHaveBeenCalled();
});
```

Add four more: `openSearchStream` and `analyzeJobs` each reject the same way; seven `searchJobs` calls in a row on one client all reject with `EVER_JOBS_URL_UNSET`, never with the circuit breaker's own "open" error, and `fetch` is never called; `new EverJobsClient("https://jobs.internal:3001")` requests a URL starting with `https://jobs.internal:3001/api/jobs/search`. The error class is exported as `EverJobsApiError`.

- [ ] **Step 2: Run** `pnpm test --testPathPatterns jobs-api/src/base-url`. Expected: FAIL (a request goes to `https://api.everjobs.ai`).

- [ ] **Step 3: Change `index.ts`.** `API_URL` becomes `process.env.EVER_JOBS_API_URL?.trim() || undefined`. The constructor keeps `baseUrl ?? API_URL`, trimmed, and stores `""` when both are missing. Add a private `requireBaseUrl(): string` that throws `new ApiError(0, EVER_JOBS_URL_UNSET)` for `""`. Call it at the top of each public method that builds a URL, before `this.execute(...)`, so the failure never reaches the circuit breaker or the retry loop.

- [ ] **Step 4: Run** the same command, then `pnpm test --selectProjects jobs-api`. Expected: PASS, with `client.test.ts` and `stream.test.ts` unchanged.

- [ ] **Step 5: Startup check.** Write the failing tests first in `startup-checks.test.ts`, beside the email-provider ones: with `EVER_JOBS_API_URL` deleted, a `console.warn` call contains `EVER_JOBS_API_URL is not set. Job sync will not run.`; with it set to `http://jobs-api:3001`, no warning mentions `EVER_JOBS_API_URL`. Then remove the `EVER_JOBS_API_URL` entry from `OPTIONAL_ENV_VARS` and add `validateJobsApi()` in the style of `validateEmailProvider()`, called right after it. A blank value counts as unset. Run `pnpm test --testPathPatterns startup-checks`. Expected: PASS.

- [ ] **Step 6: `.env.example`.** The two lines become:

```bash
# [REQUIRED for job sync] Base URL of your Ever Jobs API, for example http://localhost:3001.
# There is no default. Unset, the sync fails at once and the app logs a warning at startup.
EVER_JOBS_API_URL=
```

Change the section title from "(External job data — deployed in k8s)" to "(job data source)".

- [ ] **Step 7: Create the guard** `fork-independence.test.ts` with the three helpers from the Interfaces block and this first block:

```ts
describe("the jobs API host", () => {
  const files = [...sourceFiles("apps/web"), ...sourceFiles("packages"), "apps/web/.env.example"];
  it.each(files)("%s does not name everjobs.ai", (rel) => {
    expect(read(rel)).not.toMatch(/everjobs\.ai/i);
  });
});
```

Resolve `ROOT` the way `toolchain-versions.test.ts` does. List files with `readdirSync`, not with `git`.

- [ ] **Step 8: Run** `pnpm test --testPathPatterns fork-independence` and `pnpm check-types`. Expected: both pass.

- [ ] **Step 9: Commit**

```bash
git add packages/jobs-api/src/index.ts packages/jobs-api/src/base-url.test.ts apps/web/lib/__tests__/fork-independence.test.ts apps/web/lib/startup-checks.ts apps/web/lib/__tests__/startup-checks.test.ts apps/web/.env.example
git commit -m "feat(jobs-api): require EVER_JOBS_API_URL instead of defaulting to upstream's host"
```

---

### Task 2: The browser may reach a self-hosted Supabase

**Files:**
- Create: `apps/web/lib/supabase-hosts.ts`, `apps/web/lib/__tests__/supabase-hosts.test.ts`, `apps/web/lib/__tests__/proxy-csp.test.ts`
- Modify: `apps/web/proxy.ts:45` (the `connect-src` directive)
- Modify: `apps/web/lib/__tests__/fork-independence.test.ts`

`apps/web/next.config.ts` is not changed. Its `images.remotePatterns` only matter to `next/image`, and no component imports `next/image` (`git grep -l "next/image" -- apps packages` lists only the ESLint config, `next-env.d.ts` and a comment).

How the value is read matters here. Next.js replaces a literal `process.env.NEXT_PUBLIC_*` with its build-time value, in server bundles too (`.claude/rules/env-startup.md`). The browser bundle therefore has the Supabase URL of the build, and nothing set at run time can change where the browser connects. The security policy is sent by the server, so it reads the variable at run time through a name held in a constant, as `packages/supabase/src/server.ts` does. In an image built with the URL, both agree. In an image built without it, the browser has no Supabase client and the policy adds nothing useful, which is harmless.

**Interfaces:**
- Produces:

```ts
/** Extra connect-src sources for a Supabase that is not on *.supabase.co. Empty when none is needed. */
export function supabaseConnectSources(url: string | undefined): string[];
```

- [ ] **Step 1: Write the failing tests** in `supabase-hosts.test.ts`, one `it.each` from the table in spec D8 plus the Review Focus inputs:

```ts
const sources: [string | undefined, string[]][] = [
  [undefined, []],
  ["", []],
  ["   ", []],
  ["not a url", []],
  ["https://abc.supabase.co", []],
  ["https://sb.example.com", ["https://sb.example.com", "wss://sb.example.com"]],
  ["https://sb.example.com/", ["https://sb.example.com", "wss://sb.example.com"]],
  ["https://sb.example.com/storage/v1", ["https://sb.example.com", "wss://sb.example.com"]],
  ["http://127.0.0.1:54321", ["http://127.0.0.1:54321", "ws://127.0.0.1:54321"]],
  ["https://sb.example.com; script-src *", []],
  ["https://sb.example.com evil.example", []],
  ["javascript:alert(1)", []],
  ["ftp://sb.example.com", []],
];
```

One more test: no string returned for any input above contains a space, `;` or `,`.

- [ ] **Step 2: Run** `pnpm test --testPathPatterns supabase-hosts`. Expected: FAIL, cannot find module.

- [ ] **Step 3: Implement `supabase-hosts.ts`.** Reject an input whose trimmed text contains whitespace, `;` or `,` before parsing, because `new URL` would percent-encode it and accept it. Parse with `new URL` inside a `try`. Accept only `http:` and `https:`. Build every output from `url.protocol`, `url.hostname` and `url.port`, never from the input string. The file imports nothing.

- [ ] **Step 4: Write the failing proxy test** in `proxy-csp.test.ts` (no test covers the `Content-Security-Policy` header today). Copy the current `connect-src` directive out of the response header into the test first. Then: with `NEXT_PUBLIC_SUPABASE_URL` unset, the directive equals that copied string exactly; with it set to `https://sb.example.com` before the request, the directive also contains `https://sb.example.com` and `wss://sb.example.com`, and still contains both `*.supabase.co` entries. Set and delete the variable inside each test, not at module load, so the test proves a run-time read.

- [ ] **Step 5: Wire it in.** In `proxy.ts`, add `const SUPABASE_PUBLIC_URL_VAR = "NEXT_PUBLIC_SUPABASE_URL";` with a one-line comment (read through a variable so Next does not inline the build's value), and append `supabaseConnectSources(process.env[SUPABASE_PUBLIC_URL_VAR])` to the `connect-src` directive.

- [ ] **Step 6: Add the guard block:**

```ts
describe("apps/web/proxy.ts", () => {
  it("reads the Supabase URL at run time, not as an inlined literal", () => {
    expect(read("apps/web/proxy.ts")).not.toMatch(/process\.env\.NEXT_PUBLIC_SUPABASE_URL/);
  });
});
```

- [ ] **Step 7: Run** `pnpm test --testPathPatterns "supabase-hosts|proxy-csp|fork-independence"`, `pnpm lint`, `pnpm check-types` and `pnpm build`. Expected: all pass. The build is here because this task changes the proxy, and the next build is otherwise in Task 10.

- [ ] **Step 8: Commit**

```bash
git add apps/web/lib/supabase-hosts.ts apps/web/lib/__tests__/supabase-hosts.test.ts apps/web/lib/__tests__/proxy-csp.test.ts apps/web/proxy.ts apps/web/lib/__tests__/fork-independence.test.ts
git commit -m "feat(web): allow a self-hosted Supabase origin in the security policy"
```

---

### Task 3: The Trigger.dev project comes from the environment

**Files:**
- Modify: `trigger.config.ts:1-10`
- Modify: `apps/web/lib/__tests__/fork-independence.test.ts`, `apps/web/.env.example` (beside `TRIGGER_SECRET_KEY`)

- [ ] **Step 1: Add the failing guard block:**

```ts
describe("trigger.config.ts", () => {
  const src = read("trigger.config.ts");
  it("holds no literal project id", () => expect(src).not.toMatch(/proj_[a-z0-9]{8,}/));
  it("reads TRIGGER_PROJECT_REF", () => expect(src).toContain("process.env.TRIGGER_PROJECT_REF"));
});
```

- [ ] **Step 2: Run** `pnpm test --testPathPatterns fork-independence`. Expected: the two new tests FAIL.

- [ ] **Step 3: Change `trigger.config.ts`.** Above `defineConfig`, read and trim `process.env.TRIGGER_PROJECT_REF`. When it is empty, throw `new Error("TRIGGER_PROJECT_REF is not set. Set it to your Trigger.dev project ref (proj_...) before running the Trigger.dev CLI.")`. Pass the value as `project`. Replace the sentence "Project ref + access token live in workspace/.config/trigger.env." with "The project ref comes from TRIGGER_PROJECT_REF. Only the Trigger.dev CLI loads this file." Nothing imports this file (checked with `git grep -l trigger.config`), so the throw cannot reach the app or a test.

- [ ] **Step 4: Document** in `.env.example`, after the `TRIGGER_SECRET_KEY` line:

```bash
# [Trigger.dev CLI only] Project ref of YOUR Trigger.dev project, hosted or self-hosted.
# Not needed with SCHEDULER=cron, where an external scheduler calls the cron endpoints.
TRIGGER_PROJECT_REF=
```

- [ ] **Step 5: Run** `pnpm test --testPathPatterns fork-independence`. Expected: PASS. No package type-checks or lints the root `trigger.config.ts`, so load it directly (Node 26 runs TypeScript files):

```bash
TRIGGER_PROJECT_REF=proj_plancheck mise exec node@26.13.1 -- node -e "import('./trigger.config.ts').then(m => console.log(m.default.project))"
TRIGGER_PROJECT_REF= mise exec node@26.13.1 -- node -e "import('./trigger.config.ts').catch(e => console.log(e.message))"
```

Expected: the first prints `proj_plancheck`, the second prints the `TRIGGER_PROJECT_REF is not set` message.

- [ ] **Step 6: Commit**

```bash
git add trigger.config.ts apps/web/lib/__tests__/fork-independence.test.ts apps/web/.env.example
git commit -m "feat(triggers): read the Trigger.dev project ref from the environment"
```

---

### Task 4: The web image

**Files:**
- Modify: `.deploy/web/Dockerfile`
- Modify: `apps/web/lib/__tests__/fork-independence.test.ts`

**Interfaces:**
- Produces: build targets `runner` (the default, last in the file) and `migrate`. Task 7 builds `runner`. The workspace's Docker stack uses `migrate`.

- [ ] **Step 1: Add the failing guard block.** With `const dockerfile = read(".deploy/web/Dockerfile")`:

- every line starting with `FROM node:` matches `/^FROM node:26\.13\.1-alpine[\w.]*@sha256:[0-9a-f]{64}( AS \w+)?$/`
- it contains a line equal to `USER 1001:1001`
- it contains `ARG NEXT_PUBLIC_DOCS_URL` and `ARG NEXT_PUBLIC_MARKETING_URL`
- it contains `AS migrate` and `AS runner`, and the last `FROM` line ends with `AS runner`
- it contains `org.opencontainers.image.source` and `org.opencontainers.image.revision`
- it does not match `/gauzy|DigitalOcean|ghcr\.io\/ever-hust|trigger\.ever\.co|phc_[A-Za-z0-9]{20,}/i`

- [ ] **Step 2: Run** `pnpm test --testPathPatterns fork-independence`. Expected: the new tests FAIL.

- [ ] **Step 3: Rewrite the stages.** Get the digest with `docker buildx imagetools inspect node:26.13.1-alpine` and use the index digest (the multi-platform one), so both `amd64` and `arm64` builds resolve.

- `base`: `FROM node:26.13.1-alpine@sha256:<digest> AS base`, with `libc6-compat`, corepack and `WORKDIR /app` as today.
- `builder`: as today, plus the two new `ARG`s and their `ENV` lines beside the other `NEXT_PUBLIC_*` ones.
- `migrate`: `FROM base AS migrate`. Copy the lockfile, `pnpm-workspace.yaml`, the root `package.json`, `.npmrc`, `packages/db` and `packages/typescript-config`. Install with `pnpm install --frozen-lockfile --config.node-linker=isolated --filter "@ever-hust/db..."` using the same cache mount as the builder. The linker override is required: `.npmrc` sets `node-linker=hoisted`, and with it the filter does not narrow anything (measured in a scratch copy: 893 packages and 1.3 GB with the hoisted linker, 189 MB with the isolated one, and `drizzle-kit` runs). Then `WORKDIR /app/packages/db`, `ENV HOME=/tmp`, `USER 1001:1001` and `CMD ["timeout", "300", "node_modules/.bin/drizzle-kit", "push"]`. The command calls `drizzle-kit` directly because corepack's copy of pnpm sits under root's home, which user 1001 cannot use. It runs push because the migration files are stale (spec D5), and it never seeds. The `timeout` matters: `drizzle-kit push` asks for confirmation before a destructive change, and with no terminal it would wait forever. After 300 s the container exits non-zero instead.
- `runner`: `FROM node:26.13.1-alpine@sha256:<digest> AS runner`, so it carries no corepack and no `libc6-compat`. Create the group and user as `addgroup --system --gid 1001 nodejs && adduser --system --uid 1001 --ingroup nodejs nextjs`. Keep the three `COPY --from=builder` lines and `GIT_SHA`. Add `ARG SOURCE_URL=""` and `LABEL org.opencontainers.image.source=$SOURCE_URL org.opencontainers.image.revision=$GIT_SHA org.opencontainers.image.licenses="AGPL-3.0-or-later"`. `USER 1001:1001`.

Replace the header comment's "for the DigitalOcean k8s cluster (k8s-gauzy)" with "for any container platform". Keep `runner` as the last stage, so a build with no `--target` still produces it.

- [ ] **Step 4: Build both targets locally** under names that do not collide with the running stack:

```bash
docker build -f .deploy/web/Dockerfile --target runner -t hust-web:plan-check --build-arg NEXT_PUBLIC_APP_URL=http://localhost:8443 --build-arg NEXT_PUBLIC_APP_NAME=Hust .
docker build -f .deploy/web/Dockerfile --target migrate -t hust-migrate:plan-check .
```

Expected: both exit 0.

- [ ] **Step 5: Check the images.**

```bash
docker run --rm --entrypoint id hust-web:plan-check          # uid=1001(nextjs) gid=1001(nodejs)
docker run --rm --entrypoint sh hust-web:plan-check -c 'command -v corepack || echo none'   # none
docker images --format '{{.Repository}}:{{.Tag}} {{.Size}}' | grep plan-check
```

Expected: the ids above, `none`, and a `migrate` image under 500 MB (the builder it replaces is 3.05 GB).

Then prove both images against a scratch database on the local stack's Postgres. Read the password with `docker exec ever-local-postgres-1 printenv POSTGRES_PASSWORD` (never from an env file) and create database `hust_plan_check`.

1. Run `docker run --rm --network ever-local_default -e DATABASE_URL=postgresql://postgres:<password>@postgres:5432/hust_plan_check hust-migrate:plan-check` twice. Expected: the first run creates 28 tables, the second prints `No changes detected`, and both exit 0 as user 1001 without waiting for input.
2. Boot the runtime image, because it no longer has `libc6-compat`: `docker run -d --name hust-plan-check --network ever-local_default -e DATABASE_URL=<same URL> -e BETTER_AUTH_SECRET=<32 or more characters> -e BETTER_AUTH_URL=http://localhost:3000 hust-web:plan-check`, wait for it, then `docker exec hust-plan-check wget -qO- http://127.0.0.1:3000/api/health`. Expected: a JSON body with a healthy status. If the server fails to start for a missing shared library, put `libc6-compat` back in the runner stage and say so.

Remove the container, drop the database and remove the two `plan-check` images afterwards. Do not rebuild or restart the running stack.

- [ ] **Step 6: Run** `pnpm test --testPathPatterns "fork-independence|toolchain-versions"`. Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add .deploy/web/Dockerfile apps/web/lib/__tests__/fork-independence.test.ts
git commit -m "build(web): numeric non-root user, digest-pinned base, lean runtime and a migrate target"
```

---

### Task 5: Remove the workflows that act on upstream's infrastructure

**Files:**
- Delete: `.github/workflows/deploy-do-prod.yml`, `deploy-do-stage.yml`, `docs-deploy-do-prod.yml`, `harvest-hust-prod-env.yml`, `trigger-selfhosted-deploy.yml`, `docker-build-publish-dev.yml`, `docker-build-publish-stage.yml`, `docker-build-publish-prod.yml`, `docs-build-publish-dev.yml`, `docs-build-publish-stage.yml`, `docs-build-publish-prod.yml`
- Modify: `apps/web/lib/__tests__/fork-independence.test.ts`
- Modify: the three files outside `.github/workflows/` that name a deleted workflow: `apps/web/lib/build-info.ts`, `apps/web/lib/payments.ts` and `docs/internal/RELEASE_CASCADE.md` (listed by `git grep -l -E "deploy-do-|docker-build-publish|docs-build-publish|docs-deploy-do|harvest-hust|trigger-selfhosted" -- . ':!docs/specs' ':!docs/superpowers' ':!docs/upstream-review' ':!.github/workflows'`; run it again in case a port added one)

**Interfaces:**
- Produces, in the guard file: `const WORKFLOWS_DIR = ".github/workflows"`, `const KEPT = ["ci.yml", "claude-code-review.yml", "claude.yml", "release-image.yml", "trigger-deploy.yml"]` (sorted) and `const REWORKED: string[] = []`. `workflowChecks(file: string)` registers the house-style tests for one file. Tasks 6 to 9 each add their file name to `REWORKED`.

- [ ] **Step 1: Add the guard blocks.**

```ts
describe("workflow set", () => {
  it("holds only workflows this fork owns", () => {
    const present = readdirSync(join(ROOT, WORKFLOWS_DIR)).filter((f) => /\.ya?ml$/.test(f)).sort();
    expect(present.filter((f) => !KEPT.includes(f))).toEqual([]);
  });
});
// Jest throws on an empty table, and REWORKED is empty until Task 6.
if (REWORKED.length > 0) {
  describe.each(REWORKED)("%s follows the house style", (file) => workflowChecks(file));
}
```

`workflowChecks(file)` reads the file as text and asserts:

- on every `uses:` line, the token after `uses:` matches `/^[\w.-]+\/[\w./-]+@[0-9a-f]{40}$/`, and the rest of the line is a comment of the form `# v<digits>.<digits>.<digits>`
- a line matches `/^concurrency:/m` and a line matches `/^permissions:/m`
- every workflow, job and step name, with quotes removed, matches `/^\p{Extended_Pictographic}/u`. Collect names from lines matching `/^name:/` (workflow), `/^ {4}name:/` (job) and `/^\s+- name:/` (step) only: a `name:` key inside a `with:` block, such as an artifact name, is not a display name
- every step is named: no line matches `/^\s+- (uses|run):/`
- every job has `timeout-minutes:` (count of `timeout-minutes:` lines is at least the count of `runs-on:` lines)
- every `actions/checkout` step is followed, within its `with:` block, by `persist-credentials: false`, unless the file is in `const CREDENTIALS_KEPT: string[] = []` (empty until Task 9 decides whether a Claude workflow needs them)
- the text does not match `/ghcr\.io\/ever-hust|trigger\.ever\.co|ever-co\/ever-gauzy|do-sfo2|VERDACCIO|RUNNER_LINUX|phc_[A-Za-z0-9]{20,}|everjobs\.ai/`

The style checks start empty and grow as Tasks 6 to 9 add file names.

- [ ] **Step 2: Run** `pnpm test --testPathPatterns fork-independence`. Expected: "holds only workflows this fork owns" FAILS and lists the eleven files.

- [ ] **Step 3: Delete the eleven files** with `git rm`.

- [ ] **Step 4: Fix references.** In `build-info.ts` and `payments.ts` the mentions are comments: reword each to name `release-image.yml` or the build argument itself, and change no code. `docs/internal/RELEASE_CASCADE.md` describes upstream's deployment, so it gets one line at the top: "This describes upstream's deployment. The fork does not use it: see `docs/internal/SELF_HOSTING.md`." Do not rewrite its body.

- [ ] **Step 5: Run** `pnpm test --testPathPatterns "fork-independence|toolchain-versions|repo-docs"`. Expected: PASS. `toolchain-versions` still finds its workflow Node pin in `ci.yml`.

- [ ] **Step 6: Commit**

```bash
git add -u .github/workflows
git add apps/web/lib/__tests__/fork-independence.test.ts apps/web/lib/build-info.ts apps/web/lib/payments.ts docs/internal/RELEASE_CASCADE.md
git commit -m "ci: remove the workflows that publish to and deploy on upstream's infrastructure"
```

---

### Task 6: Rework `ci.yml`

**Files:**
- Modify: `.github/workflows/ci.yml`
- Create: `.github/scripts/classify-changes.sh`, `.github/scripts/required-checks.sh`
- Modify: `apps/web/lib/__tests__/fork-independence.test.ts`

Read `~/dev/career-ops/.github/workflows/test.yml` (the `changes` job, the gated jobs and the aggregate job) and `~/dev/llm-router/.github/workflows/docker-release.yml` (the runner label, the pin comment format, the `concurrency` comment) before editing. Copy their conventions, not their contents.

**Interfaces:**
- Produces, in the guard file: `ignoredPaths(text)` (the entries of the `push.paths-ignore` list), `triggerBlock(text, name)` (the text of one trigger under `on:`) and `runScript(rel, { stdin?, env? })`, which runs `bash <rel>` with `execFileSync` and returns `{ status, stdout, stderr }` without throwing on a non-zero exit. Tasks 7 to 9 reuse them.
- Produces: `classify-changes.sh` reads changed file names on stdin, one per line, and the patterns from the environment variable `DOCS_ONLY_PATHS`, one per line. It prints `docs_only=true` when there is at least one file and every file matches a pattern, else `docs_only=false`. A pattern ending in `/**` matches any path under that folder. Any other pattern matches that exact path. No other glob form is supported.
- Produces: `required-checks.sh` reads `DOCS_ONLY` (`true` or `false`) and `RESULTS` (space-separated `job=result` pairs). It exits 0 when every result is `success`, or `skipped` while `DOCS_ONLY` is `true`. Anything else (`failure`, `cancelled`, `skipped` on a code change, an empty `RESULTS`) exits 1 and names the job.

- [ ] **Step 1: Write the failing script tests** in the guard file.

```ts
const IGNORED = [".serena/**", ".specify/**", ".claude/**", ".remember/**", "docs/**", "apps/docs/**",
  "README.md", "CONTRIBUTING.md", "CODE_OF_CONDUCT.md", "SECURITY.md", "LICENSE", "NOTICE"];
const classify = (files: string[]) =>
  runScript(".github/scripts/classify-changes.sh", { stdin: files.join("\n"), env: { DOCS_ONLY_PATHS: IGNORED.join("\n") } }).stdout.trim();

it.each([
  [["docs/superpowers/plans/x.md"], "docs_only=true"],
  [[".serena/project.yml", "README.md"], "docs_only=true"],
  [["AGENTS.md"], "docs_only=false"],
  [["CLAUDE.md"], "docs_only=false"],
  [[".github/workflows/ci.yml"], "docs_only=false"],
  [[".deploy/web/Dockerfile"], "docs_only=false"],
  [["docs/x.md", "packages/db/src/client.ts"], "docs_only=false"],
  [["README.md.bak"], "docs_only=false"],
  [["apps/docsite/x.ts"], "docs_only=false"],
  [[], "docs_only=false"],
])("classify %j gives %s", (files, expected) => expect(classify(files)).toBe(expected));

const required = (docsOnly: string, results: string) =>
  runScript(".github/scripts/required-checks.sh", { env: { DOCS_ONLY: docsOnly, RESULTS: results } }).status;

it.each([
  ["false", "changes=success lint=success unit=success e2e=success", 0],
  ["true", "changes=success lint=skipped unit=skipped e2e=skipped", 0],
  ["false", "changes=success lint=skipped unit=skipped e2e=skipped", 1],
  ["false", "changes=success lint=success unit=failure e2e=skipped", 1],
  ["false", "changes=success lint=success unit=success e2e=cancelled", 1],
  ["true", "changes=failure lint=skipped unit=skipped e2e=skipped", 1],
  ["false", "", 1],
])("required with docs_only=%s and %s exits %i", (d, r, code) => expect(required(d, r)).toBe(code));
```

- [ ] **Step 2: Add `"ci.yml"` to `REWORKED`** and add the workflow block:

```ts
describe("ci.yml path filters", () => {
  const ci = read(".github/workflows/ci.yml");
  it("ignores exactly the documented paths on push", () => expect(ignoredPaths(ci).sort()).toEqual([...IGNORED].sort()));
  it("gives the classifier the same list", () => {
    // Only lines indented deeper than the key belong to its block.
    const block = ci.match(/^( +)DOCS_ONLY_PATHS: \|\n((?:\1 +.+\n)+)/m)?.[2] ?? "";
    expect(block.split("\n").map((l) => l.trim()).filter(Boolean).sort()).toEqual([...IGNORED].sort());
  });
  it("uses only the two pattern forms the classifier supports", () => {
    expect(IGNORED.filter((e) => !/^[\w.\/-]+(\/\*\*)?$/.test(e))).toEqual([]);
  });
  it("does not filter pull requests at the trigger", () => {
    expect(triggerBlock(ci, "pull_request")).not.toMatch(/paths(-ignore)?:/);
  });
  it("has one always-run aggregate job that calls the script", () => {
    expect(ci).toMatch(/name: ["']?✅ Required checks passed/);
    expect(ci).toMatch(/if: always\(\)/);
    expect(ci).toContain(".github/scripts/required-checks.sh");
    expect(ci).toContain(".github/scripts/classify-changes.sh");
  });
  it("keeps the literal Node pin", () => expect(ci).toMatch(/NODE_VERSION: "26\.13\.1"/));
});
```

The list appears twice in the workflow, once under `paths-ignore` and once as the `DOCS_ONLY_PATHS` value, because `on:` cannot read `env` and a shell step cannot read a YAML list. The two tests above keep them equal.

- [ ] **Step 3: Run** `pnpm test --testPathPatterns fork-independence`. Expected: the new tests FAIL (no scripts, old workflow).

- [ ] **Step 4: Write the two scripts** to the Interfaces block. `#!/usr/bin/env bash` and `set -euo pipefail`. No `eval`, and no pattern is ever passed to the shell as a glob: compare strings (`case` on a prefix, or `[[ "$f" == "$prefix"* ]]` with the prefix quoted).

- [ ] **Step 5: Rewrite `ci.yml`** to spec D3:

- Name `🧪 CI`. `permissions: contents: read`. Runner: the label the owner's workflows pin.
- Triggers: `push` to `develop` and `main` with `paths-ignore` set to the `IGNORED` list; `pull_request` to `develop` and `main` with no path filter.
- `concurrency`: group on the pull request number, else on the commit for `develop` and `main`, else on the ref. `cancel-in-progress` is true only for pull requests. A comment says why: a cancelled run on a protected branch's head commit blocks later merges.
- Job `changes` (`🔎 Classify changes`): checks out with `fetch-depth: 0`. On `pull_request` it runs `git diff --name-only "$BASE_SHA" "$HEAD_SHA" | bash .github/scripts/classify-changes.sh >> "$GITHUB_OUTPUT"`, with the two SHAs and `DOCS_ONLY_PATHS` passed through `env:`. On `push` it writes `docs_only=false` (the trigger already filtered). Output: `docs_only`.
- Jobs `lint-typecheck` (`🧹 Lint and build`), `unit-tests` (`🧪 Unit tests`), `e2e-tests` (`🎭 End-to-end tests`): each `needs: changes` and runs `if: needs.changes.outputs.docs_only != 'true'`. `e2e-tests` keeps its `needs` on the other two. Keep every existing step and its `env` values, minus the three `Configure Registry` steps. `timeout-minutes` 15, 20 and 45.
- The E2E service image becomes `postgres:18`.
- Job `required` (`✅ Required checks passed`): `needs` all four, `if: always()`, checks out, then runs `required-checks.sh` with `DOCS_ONLY` and `RESULTS` built from `needs.*.result` and passed through `env:`, never inside the script text.
- Pin every action from the table in Global Constraints. Every step has an emoji name, matching the vocabulary in the owner's workflows (`📥 Check out repository`, `⚙️ Set up Node.js`, `📦 Install dependencies`).
- `OPENROUTER_API_KEY` stays a secret reference on the E2E step only.

- [ ] **Step 6: Run** `pnpm test --testPathPatterns "fork-independence|toolchain-versions"`. Expected: PASS.

- [ ] **Step 7: Lint the workflow and scripts.** `actionlint .github/workflows/ci.yml` and `zizmor .github/workflows/ci.yml` (both are installed; `command -v` confirms). Expected: no errors. Fix findings instead of silencing them. An ignore comment needs a reason on the same line.

- [ ] **Step 8: Prove Postgres 18 locally**, since CI cannot run before the first push. Start a throwaway `postgres:18` container on a free port, run `pnpm db:push` against it twice, then the job-store integration test with `JOBS_SYNC_IT_DATABASE_URL` set to it (the exact command is in the E2E job). Expected: 28 tables, `No changes detected` on the second push, the integration test passes. Remove the container. If anything fails on 18, keep `postgres:16` in the workflow and report the failure with its output: do not work around it.

- [ ] **Step 9: Commit**

```bash
git add .github/workflows/ci.yml .github/scripts/classify-changes.sh .github/scripts/required-checks.sh apps/web/lib/__tests__/fork-independence.test.ts
git commit -m "ci: SHA-pinned, path-filtered CI with one required check"
```

---

### Task 7: Publish the image on a version tag

**Files:**
- Create: `.github/workflows/release-image.yml`, `.github/scripts/check-release.sh`
- Modify: `apps/web/lib/__tests__/fork-independence.test.ts`

**Interfaces:**
- Consumes: the `runner` target from Task 4 with its `GIT_SHA` and `SOURCE_URL` build arguments, and `runScript`, `triggerBlock` from Task 6.
- Produces: `check-release.sh` reads `REF_NAME` and `APP_URL` from the environment. For a `REF_NAME` matching `^v[0-9]+\.[0-9]+\.[0-9]+$` and a non-blank `APP_URL` it prints `version=<major>.<minor>.<patch>` and exits 0. Otherwise it exits 1 and prints one of: `<ref> is not a release tag. Push a tag of the form v1.2.3.` or `NEXT_PUBLIC_APP_URL is not set. Add it as a repository variable before tagging a release.`

- [ ] **Step 1: Write the failing script tests:**

```ts
const release = (ref: string, url: string) =>
  runScript(".github/scripts/check-release.sh", { env: { REF_NAME: ref, APP_URL: url } });

it("accepts a plain release tag", () => {
  const r = release("v1.2.3", "https://app.example.com");
  expect(r.status).toBe(0);
  expect(r.stdout.trim()).toBe("version=1.2.3");
});
it.each(["v1.2", "v1.2.3-rc1", "1.2.3", "v1.2.3.4", "develop", "v1.2.3 ", ""])("rejects %j", (ref) => {
  const r = release(ref, "https://app.example.com");
  expect(r.status).toBe(1);
  expect(r.stdout + r.stderr).toContain("is not a release tag");
});
it.each(["", "   "])("rejects a blank app URL %j", (url) => {
  const r = release("v1.2.3", url);
  expect(r.status).toBe(1);
  expect(r.stdout + r.stderr).toContain("NEXT_PUBLIC_APP_URL is not set");
});
```

- [ ] **Step 2: Add `"release-image.yml"` to `REWORKED`** and add the workflow block:

```ts
describe("release-image.yml", () => {
  const wf = read(".github/workflows/release-image.yml");
  it("is triggered by version tags and never by a branch", () => {
    expect(triggerBlock(wf, "push")).toContain('"v[0-9]+.[0-9]+.[0-9]+"');
    expect(triggerBlock(wf, "push")).not.toMatch(/branches:/);
  });
  it("runs the release check before logging in or building", () => {
    const check = wf.indexOf(".github/scripts/check-release.sh");
    expect(check).toBeGreaterThan(-1);
    expect(check).toBeLessThan(wf.indexOf("docker/login-action"));
    expect(check).toBeLessThan(wf.indexOf("docker/build-push-action"));
  });
  it("names no repository", () => {
    expect(wf).toContain("GITHUB_REPOSITORY");
    expect(wf).not.toMatch(/ghcr\.io\/[a-z0-9]/);
  });
  it("builds for amd64 with provenance and an SBOM, and never cancels", () => {
    expect(wf).toMatch(/platforms: linux\/amd64/);
    expect(wf).toMatch(/provenance: mode=max/);
    expect(wf).toMatch(/sbom: true/);
    expect(wf).toMatch(/cancel-in-progress: false/);
  });
  it("asks for no permission beyond pushing the package", () => {
    expect(wf).not.toMatch(/id-token: write|attestations: write/);
  });
});
```

- [ ] **Step 3: Run** `pnpm test --testPathPatterns fork-independence`. Expected: the new tests FAIL.

- [ ] **Step 4: Write `check-release.sh`** to the Interfaces block, in the style of the Task 6 scripts. The GitHub tag filter is a glob and cannot express "nothing after the patch number", and a manual run can start from any ref, so this script is the real gate.

- [ ] **Step 5: Write `release-image.yml`** to spec D4:

- Name `🐳 Release image`. Trigger: `push` with `tags: ["v[0-9]+.[0-9]+.[0-9]+"]`, plus `workflow_dispatch`.
- `permissions: contents: read` at the top. The job adds `packages: write` and nothing else: BuildKit attaches the provenance and SBOM to the pushed image itself.
- `concurrency`: one group per ref, `cancel-in-progress: false`, with a comment: a half-pushed image must never be cancelled.
- Steps, each with an emoji name: check out with `persist-credentials: false`; run `check-release.sh` with `REF_NAME: ${{ github.ref_name }}` and `APP_URL: ${{ vars.NEXT_PUBLIC_APP_URL }}` in `env:`, appending its output to `GITHUB_OUTPUT`; compute `IMAGE=ghcr.io/${GITHUB_REPOSITORY,,}-web` into `GITHUB_ENV`; set up Buildx; log in to `ghcr.io` with `github.actor` and `secrets.GITHUB_TOKEN`; build and push.
- Build: `file: ./.deploy/web/Dockerfile`, `target: runner`, `platforms: linux/amd64`, tags `<image>:<version>` and `<image>:<commit sha>`, cache `type=gha` (from and to), `provenance: mode=max`, `sbom: true`.
- Build arguments exactly as the table in spec D4, plus `SOURCE_URL=${{ github.server_url }}/${{ github.repository }}`. Variables and the one secret reach the step through `build-args`, never through a `run:` script.
- No `:latest` tag. `home-cluster` pins the version and its digest.
- A last step writes the pushed image reference and the build step's `digest` output to the job summary, so the person bumping `home-cluster` can copy `tag@sha256`.

- [ ] **Step 6: Run** `pnpm test --testPathPatterns fork-independence`, then `actionlint` and `zizmor` on this file. Expected: PASS and no errors.

- [ ] **Step 7: Commit**

```bash
git add .github/workflows/release-image.yml .github/scripts/check-release.sh apps/web/lib/__tests__/fork-independence.test.ts
git commit -m "ci: publish the web image to GHCR when a version tag is pushed"
```

---

### Task 8: One manual Trigger.dev deploy, hosted or self-hosted

**Files:**
- Rewrite: `.github/workflows/trigger-deploy.yml`
- Modify: `apps/web/lib/__tests__/fork-independence.test.ts`

**Interfaces:**
- Consumes: `TRIGGER_PROJECT_REF` as read by `trigger.config.ts` (Task 3).

- [ ] **Step 1: Add `"trigger-deploy.yml"` to `REWORKED`** and add this block:

```ts
describe("trigger-deploy.yml", () => {
  const wf = read(".github/workflows/trigger-deploy.yml");
  it("is manual only", () => {
    expect(wf).toMatch(/workflow_dispatch:/);
    expect(wf).not.toMatch(/^\s+push:/m);
  });
  it("pins the CLI to the SDK version in packages/triggers", () => {
    const sdk = JSON.parse(read("packages/triggers/package.json")).dependencies["@trigger.dev/sdk"].replace(/^[\^~]/, "");
    expect(wf).toContain(`trigger.dev@${sdk}`);
    expect(wf).not.toContain("trigger.dev@latest");
  });
  it("takes the instance and project from configuration", () => {
    expect(wf).toContain("vars.TRIGGER_PROJECT_REF");
    expect(wf).toContain("vars.TRIGGER_API_URL");
    expect(wf).toContain("secrets.TRIGGER_ACCESS_TOKEN");
    expect(wf).not.toMatch(/proj_[a-z0-9]{8,}/);
  });
  it("can log in to a self-hosted instance's registry, and only then", () => {
    expect(wf).toContain("vars.TRIGGER_REGISTRY != ''");
    expect(wf).toContain("secrets.TRIGGER_REGISTRY_PASSWORD");
  });
});
```

- [ ] **Step 2: Run** `pnpm test --testPathPatterns fork-independence`. Expected: the `trigger-deploy.yml` tests FAIL.

- [ ] **Step 3: Rewrite the workflow** to spec D7. Read the two workflows it replaces first. The current `trigger-deploy.yml` is in the tree. Task 5 deleted `trigger-selfhosted-deploy.yml`, so read it from history: `git log --oneline -1 -- .github/workflows/trigger-selfhosted-deploy.yml` names the deleting commit, and `git show <that commit>^:.github/workflows/trigger-selfhosted-deploy.yml` prints the file. Carry over what a deploy needs and nothing that names upstream.

- Name `⏰ Deploy Trigger.dev tasks`. `workflow_dispatch` with two inputs: `environment`, a choice of `prod`, `staging` and `preview`, default `prod`; and `branch`, optional text, used only with `preview`. `permissions: contents: read`. `concurrency` group `trigger-deploy`, `cancel-in-progress: false`. One job, `timeout-minutes: 20`.
- Steps: fail with a message naming the variable when `vars.TRIGGER_PROJECT_REF` is empty; check out; set up pnpm and Node (write it as `node-version: "26.13.1"`, which `toolchain-versions.test.ts` then checks); install with `--frozen-lockfile --ignore-scripts`.
- A registry login that runs only when `vars.TRIGGER_REGISTRY` is not empty: `docker/login-action` with `registry: ${{ vars.TRIGGER_REGISTRY }}`, `username: ${{ vars.TRIGGER_REGISTRY_USERNAME }}` and `password: ${{ secrets.TRIGGER_REGISTRY_PASSWORD }}`. A self-hosted Trigger.dev has no remote builder: the CLI builds the task image on the runner and pushes it to the instance's registry, so the runner has to be logged in. Trigger.dev Cloud needs no login, and the step is skipped.
- Deploy: `pnpm dlx "trigger.dev@<sdk version>" deploy --env "$TARGET_ENV" --project-ref "$TRIGGER_PROJECT_REF"`, adding `--api-url "$TRIGGER_API_URL"` only when that variable is not empty, and `--branch "$TARGET_BRANCH"` only when the environment is `preview` and the input is not empty. These flags exist in `trigger.dev@4.4.6 deploy --help`. Build the argument list as a bash array, so an empty value adds no empty argument.
- `TRIGGER_ACCESS_TOKEN`, `TRIGGER_PROJECT_REF`, `TRIGGER_API_URL` and both inputs reach the script through the deploy step's own `env:`, so the install step never sees the token.

Nothing here has run against a Trigger.dev instance, hosted or self-hosted. Say so in the report. The first real deploy is the proof.

- [ ] **Step 4: Run** `pnpm test --testPathPatterns "fork-independence|toolchain-versions"` and the linters. Expected: PASS and no errors.

- [ ] **Step 5: Commit**

```bash
git add .github/workflows/trigger-deploy.yml apps/web/lib/__tests__/fork-independence.test.ts
git commit -m "ci: one manual Trigger.dev deploy for a hosted or self-hosted instance"
```

---

### Task 9: Rework the two Claude workflows

**Files:**
- Modify: `.github/workflows/claude.yml`, `.github/workflows/claude-code-review.yml`
- Modify: `apps/web/lib/__tests__/fork-independence.test.ts`

- [ ] **Step 1: Add both file names to `REWORKED`** and add this block:

```ts
describe("the Claude workflows", () => {
  it("the review still runs only for the temp branch", () => {
    expect(triggerBlock(read(".github/workflows/claude-code-review.yml"), "pull_request")).toMatch(/branches:\s*\[temp\]/);
  });
  it.each(["claude.yml", "claude-code-review.yml"])("%s skips its work without the token", (file) => {
    const wf = read(`.github/workflows/${file}`);
    expect(wf).toContain("steps.guard.outputs.enabled == 'true'");
  });
  it("REWORKED covers every workflow", () => expect([...REWORKED].sort()).toEqual(KEPT));
});
```

- [ ] **Step 2: Run** `pnpm test --testPathPatterns fork-independence`. Expected: the house-style tests for both files FAIL.

- [ ] **Step 3: Rework both files** to spec D3 and change nothing they do. Names `🤖 Claude` and `🔍 Claude code review`. Add `permissions: contents: read` at the top and keep each job's own grants, except `id-token: write` on the review job, which goes unless the action's current documentation requires it (check `https://github.com/anthropics/claude-code-action` first and say what you found). Add `timeout-minutes: 30`. Replace the `vars.RUNNER_*` expression with the house runner label. `concurrency`: `claude-${{ github.event.issue.number || github.event.pull_request.number }}` with `cancel-in-progress: false` for `claude.yml` (a request in progress is not dropped), and `claude-review-${{ github.event.pull_request.number }}` with `cancel-in-progress: true` for the review. Pin the two actions. Give every step an emoji name. Keep the guard step, the `@claude` conditions and `branches: [temp]` exactly.

For `persist-credentials`: read the action's setup documentation at the pinned release. If it says the action brings its own token for git operations, set `persist-credentials: false` on both checkouts. If it needs the checkout's credentials, leave them, add the file name to `CREDENTIALS_KEPT` in the guard with a comment quoting the sentence that says so, and add a `zizmor` ignore comment with the same reason on the checkout step. Report which it was.

- [ ] **Step 4: Run** `pnpm test --testPathPatterns fork-independence` and the linters on both files. Expected: PASS and no errors.

- [ ] **Step 5: Commit**

```bash
git add .github/workflows/claude.yml .github/workflows/claude-code-review.yml apps/web/lib/__tests__/fork-independence.test.ts
git commit -m "ci: bring the Claude workflows to the house style, review still limited to temp"
```

---

### Task 10: Record the decisions and tell a deployer what the image needs

**Files:**
- Create: `docs/internal/SELF_HOSTING.md`
- Modify: `docs/upstream-review/deviations.md`
- Modify: `.claude/rules/unit-tests.md` (the "Guards a bump must pass" list), `.claude/rules/env-startup.md` (the "Startup checks" list), `.claude/skills/upstream-review/SKILL.md` (only if it names a deleted workflow)
- Modify: `README.md` (only lines that tell a reader to use a deleted workflow or `api.everjobs.ai`)
- Modify: `AGENTS.md:128` and `CLAUDE.md:37` (the two sentences that say there is no `origin`)

- [ ] **Step 1: Write `SELF_HOSTING.md`.** Check each statement against the code before writing it. Sections, in this order:

1. **The image.** Where it is published (`ghcr.io/jrmatherly/assay-web:<version>`, by a version tag), `linux/amd64`, the `migrate` target and what it runs.
2. **Build-time settings.** The table from spec D4, and the fact that an image serves one deployment's hostnames. Say plainly that `NEXT_PUBLIC_SUPABASE_URL` is compiled into the browser bundle: the browser connects to the URL of the build, and setting it only at run time changes the server and the security policy but not the browser.
3. **Runtime environment.** Required and optional keys, grouped as `apps/web/.env.example` groups them, taken from that file and from `apps/web/lib/startup-checks.ts`. Name the keys only. Mark which are secrets.
4. **Running the container.** Port 3000. Health at `GET /api/health`. Runs as `1001:1001`. With a read-only root filesystem, mount writable volumes at `/tmp` and `/app/apps/web/.next/cache`. Next exits at once on `SIGTERM`, so give the pod a `preStop` delay and a `terminationGracePeriodSeconds` above it; `apps/web/lib/jobs-sync-inflight-marker.ts` describes the marker file a hook can wait on.
5. **The schema.** Run the `migrate` target before the app starts. It uses `drizzle-kit push`. State which Postgres versions Task 6 proved (16, and 18 if its check passed). A push that would drop or truncate data asks for confirmation, and the image exits non-zero after 300 s instead of waiting: apply such a change by hand, from a terminal.
6. **Scheduled work without Trigger.dev.** Set `SCHEDULER=cron`. One table of every call an external scheduler must make: the path (from `packages/triggers/src/cron-endpoints.ts` plus `/api/jobs/sync`), the method, the request body where there is one (job alerts take `frequencies`; the sync takes `mode` and `deadlineMs`), the cron expression (from the `cron:` values under `packages/triggers/src/`), and the client timeout. Every call sends `Authorization: Bearer <CRON_SECRET>`. Point at `.deploy/k8s/sync-cronjob.yaml` as a worked example and say that Flux post-build substitution rewrites `${...}`, so a copy for a Flux cluster must avoid that syntax.
7. **Optional services.** Supabase (hosted or self-hosted: `SUPABASE_URL` and the service role key for the server at run time, `NEXT_PUBLIC_SUPABASE_URL` and the anon key at build time for the browser; an `http://` origin works only outside production, where the policy upgrades insecure requests), Trigger.dev (hosted or self-hosted, `trigger-deploy.yml` and its variables, including the registry login a self-hosted instance needs), Redis for rate limits, email by Resend or SMTP.

- [ ] **Step 2: Update `deviations.md`.** Remove the five rows under "Undecided". If the section is then empty, replace its table with one line: "None open." Add these rows to the main table (verdict column in full sentences, in the style of the existing rows), each citing the spec and the guard test:

| Area | Verdict for an upstream change |
| --- | --- |
| Workflows: eleven deleted, `ci.yml` and the two Claude workflows reworked, `release-image.yml`, `trigger-deploy.yml` and `.github/scripts/` ours | SKIP a change to a deleted workflow. ADAPT a real fix to `ci.yml`, `claude.yml` or `claude-code-review.yml` by hand, keeping pins, names, filters and the one required check. Never take an upstream workflow file as is: `fork-independence.test.ts` fails on it. |
| `.deploy/k8s/` and `.deploy/docs/` kept, unused | ADOPT a change to the two CronJob files (a test reads them). SKIP the rest. |
| `.deploy/web/Dockerfile`: numeric user, digest pin, `migrate` stage, labels | ADAPT by hand. Keep every `FROM node:` line on the pinned version with a digest. |
| No default jobs API host | ADAPT a change to `packages/jobs-api/src/index.ts` keeping `requireBaseUrl`. A port that names `everjobs.ai` in source fails the guard. |
| Supabase origin from configuration | ADAPT a change to the `connect-src` line of `apps/web/proxy.ts`, keeping the call into `supabase-hosts.ts` and the run-time read of the variable. |
| Trigger.dev project ref from the environment | ADAPT a change to `trigger.config.ts`, keeping `TRIGGER_PROJECT_REF`. |

Then add a new section after the main table:

```markdown
## Decided, not yet landed

Decisions that are made but whose code or infrastructure does not exist yet. Each says what has to
exist before its verdict changes.

| Decision | Effect on an upstream change |
| --- | --- |
| The fork's repository is `jrmatherly/Assay` (`origin`), public and empty. Nothing has been pushed. No workflow names it: they use `github.repository`. | None. Before the first push, the owner sets the repository variables in `docs/internal/SELF_HOSTING.md`. After it, a branch rule requires the check `✅ Required checks passed`. |
| The fork deploys from the owner's cluster repository, which holds the manifests. | SKIP upstream deploy changes. `docs/internal/SELF_HOSTING.md` is what that repository reads. |
| The fork is named Assay (decided 2026-12-03). The code rename comes later. Until then "Hust", `hust.so` defaults and `@ever-hust/*` stay, and nothing is renamed piecemeal. | None now. When the rename starts, it lands as a rename table applied by the driver's `fork_paths` function, and every later port becomes ADAPT through `--port`. |
| A docs image will be built, not with Docusaurus. The tool is not chosen. | SKIP changes to upstream's docs workflows. MONITOR changes under `apps/docs/`. |
```

- [ ] **Step 3: Rules.** In `unit-tests.md`, add a bullet to "Guards a bump must pass": "`apps/web/lib/__tests__/fork-independence.test.ts` fails when a workflow is not SHA-pinned, lacks `concurrency`, `permissions` or emoji names, or when upstream's registry, hosts or project ids come back. An upstream port that touches `.github/workflows/`, `.deploy/web/Dockerfile`, `trigger.config.ts` or `packages/jobs-api/src/index.ts` must pass it." In `env-startup.md`, add: "A warning is logged when `EVER_JOBS_API_URL` is unset. The server still starts and the job sync fails at once."

- [ ] **Step 3b: The two instruction files.** `AGENTS.md:128` becomes: "Never `git merge` or `git pull` from `upstream`, and never push to it. `origin` is `jrmatherly/Assay`, the fork's own repository. Push to it only when the owner asks." `CLAUDE.md:37` becomes: "Sessions are interactive: commit only when asked, and push only when asked. `origin` is the fork's repository (`jrmatherly/Assay`, public). `upstream` has a dead push URL, and push, merge and pull of it are denied." Then run `pnpm test --testPathPatterns repo-docs`, because that test reads both files. Expected: PASS.

- [ ] **Step 4: README.** Fix only what is now false: a line that tells a reader to rely on a deleted workflow or on `api.everjobs.ai`. Point to `docs/internal/SELF_HOSTING.md`. Leave the rest of the README as upstream wrote it.

- [ ] **Step 5: Run everything.** `TZ=UTC mise exec node@26.13.1 -- pnpm test`, then `pnpm lint`, `pnpm check-types` and `pnpm build`. Expected: all pass.

- [ ] **Step 6: Commit**

```bash
git add docs/internal/SELF_HOSTING.md docs/upstream-review/deviations.md .claude/rules/unit-tests.md .claude/rules/env-startup.md .claude/skills/upstream-review/SKILL.md README.md AGENTS.md CLAUDE.md
git commit -m "docs(fork): record the fork-independence decisions and what a deployer needs"
```

- [ ] **Step 7: Hand over what lives outside this repository.** Report these to the owner. Do none of them without being asked:

1. The workspace's Docker stack (`/Users/jason/dev/washplant/docker-compose.yml`): build `hust-db-init` from the `migrate` target, run the seed as its own step, and move `postgres:16` to `postgres:18` when the owner wants the stack to match the cluster.
2. The owner's private cross-repo reference and decision log need an entry for "Assay and Trommel deploy from home-cluster". Cite those files by path only.
3. The Trommel fork needs the same decisions, in a session there, together with the `ziprecruiter` and `zip_recruiter` mismatch.
4. Before the first push to `jrmatherly/Assay`: set the repository variables, and add `TRIGGER_ACCESS_TOKEN` and `CLAUDE_CODE_OAUTH_TOKEN` only if wanted. After the first release: make the GHCR package public, and add a branch rule requiring `✅ Required checks passed`. `git push -u origin develop` switches `develop` from tracking `upstream/develop` to `origin/develop`, so check the upstream-review driver still compares against `upstream` afterwards.
