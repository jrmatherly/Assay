# UI Review Follow-ups Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Status:** Finished 2026-12-10. Tasks 1 to 8 landed on `develop` (`f9dc5b8`..`f245486`); Task 9 moved to its own plan (`docs/superpowers/plans/completed/2026-12-10-phone-top-bar.md`). Released in Assay v0.3.29 (signed tag on `d1b1718`, CI 48656200939 green incl. E2E, release 48658464180), live 22:20 UTC 2026-12-10. Written 2026-12-10, then reviewed once (Fable, 20 findings), each checked against the code and applied as "Review record" at the end describes.

**Goal:** Fix the open findings from the 2026-12-10 live UI review and the code reviews of v0.3.25 to v0.3.28, and record the findings that wait on data or on the owner.

**Architecture:** Nine small, independent changes to `apps/web` and `packages/ai`, each landing as its own commit on `develop`, then one release. No shared module is introduced. Two tasks change what the user sees in a way a test can't judge (the dashboard's phone layout, the inbox presets' real servers), so they start with a prototype or probe and may be dropped.

**Tech Stack:** Next.js 16 App Router, React 19, Tailwind 4.1 (`pointer-coarse:` variant available, unused so far), zustand 5, react-markdown 10 with rehype-raw and rehype-sanitize, Jest (ts-jest, Node environment), Playwright.

**Spec:** This plan has no separate spec. The findings below are the requirements. Each one names where it was found.

## Findings this plan covers

| # | Finding | Source |
|---|---|---|
| F1 | The dashboard's job detail panel shows the description as plain paragraphs, so Markdown (`**`, `[text](url)`, `#`, lists) shows raw. The job page renders it with `JobDescription`. | UI review, 2026-12-10 |
| F2 | Card previews drop every `#`, so "C#" reads "C"; raw HTML tags and setext heading underlines (`===`, `---`) show. | v0.3.26 review |
| F3 | The chat's `searchJobs` tool cuts each description at 300 characters of raw Markdown, which can leave half a link (`[Acme](https://ac...`). | v0.3.26 review |
| F4 | The Jobs page's filters reset when you open a job and come back. | v0.3.28 review |
| F5 | The Best for me toggle's accessible name flips to "Sort by most recent" while `aria-pressed` is true, so a screen reader hears the wrong control. | v0.3.28 review |
| F6 | On touch screens the breadcrumb's home and section links are each at least 44 px wide, which leaves wide gaps around the chevrons. | v0.3.27 review |
| F7 | The admin users list prints its total without thousands separators. | v0.3.27 review |
| F8 | `apps/web/components/layout/split-screen.tsx` (from upstream) is dead: nothing imports it. | v0.3.27 review |
| F9 | Regional Yahoo domains (yahoo.co.uk, yahoo.fr) get a Yahoo help link but no server preset. AOL and Fastmail get the "Your own domain?" hint although they are not custom domains. | v0.3.25 review |
| F10 | On phones `/dashboard` always gives up a 64 px strip at the top (`pt-16` on `<main>`, which is `overflow-hidden`), tightening the overlay region and the job list. | v0.3.26 review |

## Global Constraints

- pnpm only. Tests run as `pnpm test --selectProjects <project> <path>` from the repo root, never `pnpm test -- …`. Projects used here: `web-lib`, `ai`.
- Commit straight to `develop`, one commit per task. Commit, push and tag each need the owner's yes.
- Match the style around each edit; never run `pnpm format` over a whole file (`CLAUDE.md`).
- Every task that changes or deletes an upstream file adds or extends a row in `docs/upstream-review/deviations.md` and a line in the matching `.claude/rules/*.md` file, in short declarative sentences, in that task's commit.
- Before pushing a change to what a page shows, search `tests/e2e/` for the text or label and update the specs in the same commit (`.claude/rules/web-ui.md`).
- `next dev` and `scripts/e2e-local.sh` write `apps/web/AGENTS.md`; delete it before committing.
- Local E2E: `mise x conda:postgresql@18.7 -- scripts/e2e-local.sh <spec> [-g <name>]`. The mise `psql` shim has no version set on this machine, and the `assay-it-pg` container must be running (`docker start assay-it-pg`).
- Tailwind emits only classes that appear in source. A class injected on the live site measures nothing unless the live CSS already has it, so inject the equivalent inline style instead.
- A job count shown to users uses `toLocaleString()`.

## Review Focus

1. Angle brackets that are not HTML in a preview (F2): "Pay < 100k, experience > 5 years", "I <3 Go", `<jobs@acme.test>` and `<https://…>` stay as they are. Task 2 pins all four.
2. HTML-bodied descriptions (F1, F2): block tags must not join words in a preview ("About us We build"), and the panel must render HTML with no `<script>` surviving. Task 2's unit tests and Task 4's E2E spec pin both.
3. The chat excerpt also feeds the job cards (`use-canvas-sync.ts:127`, `job-card.tsx:438`), and a card's legitimacy hint counts `description.length` against 300 (`legitimacy.ts:38`). Task 3 keeps the excerpt Markdown, and its length rule unchanged for every description with no link at the cut.
4. Filters restored on return while Load more had loaded page 2 (F4): the list reloads from page 1 with the kept filters, and the count line matches. Task 5's E2E step asserts the count.
5. A screen reader on the Best for me toggle in both states (F5): one stable name, with the state carried by `aria-pressed` only. Task 6 asserts the name in both states.

---

## Landing order and dependencies

| Task | Commit subject | Depends on | Files it may touch |
|---|---|---|---|
| 1 | `chore(web): delete the unused SplitScreen` | none | `apps/web/components/layout/split-screen.tsx`, `.claude/rules/web-ui.md`, `docs/upstream-review/deviations.md` |
| 2 | `fix(web): keep C# in card previews, drop HTML tags and setext underlines` | none | `apps/web/lib/text-blocks.ts`, `apps/web/lib/__tests__/text-blocks.test.ts`, rule, deviations |
| 3 | `fix(ai): never end a searchJobs excerpt inside a link` | none | `packages/ai/src/tools/search-jobs.ts`, `packages/ai/src/tools/search-jobs.test.ts`, `.claude/rules/ai-chat.md`, deviations |
| 4 | `fix(web): render Markdown in the job detail panel` | none | `apps/web/components/canvas/job-detail-panel.tsx`, maybe `apps/web/components/jobs/job-description.tsx`, `tests/e2e/authed/job-detail-panel.authed.spec.ts` (new), rule, deviations |
| 5 | `fix(web): keep the Jobs page filters when coming back` | none | `apps/web/lib/stores/job-store.ts`, `apps/web/app/(dashboard)/jobs/page.tsx`, `tests/e2e/authed/jobs-filters.authed.spec.ts` (new), rule, deviations |
| 6 | `fix(web): give the Best for me toggle one accessible name` | 5 (rule line it extends) | `apps/web/components/canvas/jobs-canvas.tsx`, `tests/e2e/authed/saved-evaluation.authed.spec.ts`, rule, deviations |
| 7 | `fix(web): close the breadcrumb gaps on touch screens, format the admin users count` | none | `apps/web/components/shared/breadcrumbs.tsx`, `apps/web/app/(admin)/admin/users/page.tsx`, rule, deviations |
| 8 | `fix(web): server presets for regional Yahoo, AOL and Fastmail` | probe first | `apps/web/lib/mail.ts`, `apps/web/lib/__tests__/mail-detect-preset.test.ts`, `apps/web/components/inbox/inbox-connect.tsx`, `.claude/rules/auth-guests.md`, deviations |
| 9 | `fix(web): give /dashboard its phone strip back` | prototype, owner review | `apps/web/app/(dashboard)/dashboard/page.tsx`, maybe `apps/web/components/layout/chat-shell.tsx`, rule, deviations |
| 10 | Release v0.3.29 | the tasks that landed | none (tag, deploy request, live checks) |

Every task except Task 6 branches from `develop` independently; Task 6 extends Task 5's rule line, so it lands after Task 5. Tasks 8 and 9 may be dropped after their probe or prototype. The release takes whatever landed.

---

### Task 1: Delete the unused SplitScreen (F8)

**Files:**
- Delete: `apps/web/components/layout/split-screen.tsx` (present at the fork point `9e671e8`)

- [ ] **Step 1: Prove it is unused**

Run: `git grep -n -E "split-screen|SplitScreen" -- apps packages tests ':!apps/web/components/layout/split-screen.tsx'`
Expected: no output. If anything matches, stop and report it.

- [ ] **Step 2: Delete the file and check**

Run: `git rm apps/web/components/layout/split-screen.tsx && pnpm check-types && pnpm lint`
Expected: both pass.

- [ ] **Step 3: Docs**

`.claude/rules/web-ui.md` line 23 describes `apps/web/components/layout/` as "sidebar, split-screen layout, chat shell": make it "sidebar, chat shell". Run `git grep -n -i "split-screen" -- .claude` for any other mention. Mentions under `docs/` (the PRD, index) describe the product's split-screen UI and stay.

Add a deviations row: "Upstream's `SplitScreen` component | Deleted: nothing imported it | 2026-12-10 | SKIP an upstream change to it, unless upstream starts using it. | `.claude/rules/web-ui.md`".

- [ ] **Step 4: Commit**

```bash
git add -A apps/web/components/layout .claude/rules/web-ui.md docs/upstream-review/deviations.md
git commit -m "chore(web): delete the unused SplitScreen"
```

---

### Task 2: Keep `C#` in card previews; drop HTML tags and setext underlines (F2)

**Files:**
- Modify: `apps/web/lib/text-blocks.ts:36-52` (`previewText`)
- Test: `apps/web/lib/__tests__/text-blocks.test.ts` (the `describe("previewText", …)` block)

**Interfaces:**
- `previewText(markdown: string): string` keeps its signature and its one caller (`job-card.tsx:438`).
- Unchanged: it reads at most the first 1,000 characters; an image or link keeps its text; a backslash escape keeps its character; `*`, `_` and backticks go.
- New:
  - A heading marker (`#` to `######` followed by a space, at a line start) goes; any other `#` stays.
  - HTML tags go and their text stays. Block tags and `<br>` become a space.
  - A line of only `=` or only `-` (three or more) goes.
  - Runs of spaces collapse, and the result is trimmed.

- [ ] **Step 1: Write the failing tests**

```ts
it("keeps a # that is not a heading marker", () => {
  expect(previewText("Skills: C#, F# and #remote work")).toBe("Skills: C#, F# and #remote work");
  expect(previewText("#Hiring now")).toBe("#Hiring now");
});
it("drops heading markers at a line start", () => {
  expect(previewText("## Role\n### Duties")).toBe("Role\nDuties");
});
it("drops HTML tags, keeping their text and the space between blocks", () => {
  expect(previewText("<p>Build <b>APIs</b><br/>in Go</p>")).toBe("Build APIs in Go");
  expect(previewText("<p>About us</p><p>We build</p><ul><li>Go</li><li>Rust</li></ul>")).toBe("About us We build Go Rust");
});
it("keeps angle brackets that are not tags", () => {
  expect(previewText("Pay < 100k, experience > 5 years. I <3 Go")).toBe("Pay < 100k, experience > 5 years. I <3 Go");
  expect(previewText("Mail <jobs@acme.test> or see <https://acme.test>")).toBe("Mail <jobs@acme.test> or see <https://acme.test>");
});
it("drops setext heading underlines", () => {
  expect(previewText("About us\n========\nWe ship\n---\nfast")).toBe("About us\nWe ship\nfast");
});
```

The existing case `"## **Role** ![logo](https://x.test/a.png) \`Go\`"` now expects `"Role logo Go"` (trimmed, no leading space). Update it.

- [ ] **Step 2: Run them to see them fail**

Run: `pnpm test --selectProjects web-lib apps/web/lib/__tests__/text-blocks.test.ts`
Expected: FAIL on the new cases and the updated heading case.

- [ ] **Step 3: Implement in `apps/web/lib/text-blocks.ts`**

After the 1,000-character slice, in this order:
1. `<br\s*\/?>` and block tags (`/<\/?(?:p|div|li|ul|ol|h[1-6]|tr|td|th|table|section|blockquote)\b[^<>]*>/gi`) become a space.
2. Remaining tags go: `/<\/?[a-zA-Z][a-zA-Z0-9-]*(?:\s[^<>]*)?\/?>/g`. A tag name must be followed by whitespace, `/` or `>`, so `<3`, `<jobs@acme.test>` and `<https://…>` don't match (checked by running it).
3. Lines matching `/^[ \t]*(?:=+|-+)[ \t]*$/gm` with three or more characters go, with their newline.
4. `/^#{1,6}[ \t]+/gm` goes.
5. Then the existing image, link and escape steps, with `#` taken out of the stripped character class.
6. Collapse runs of spaces (`/ {2,}/g` → one space), and trim.

Update the doc comment and the cap comment to match. HTML entities (`&amp;`) stay as they are; `decodeHtmlEntities` in `@ever-hust/utils` is there if a later report asks for it.

- [ ] **Step 4: Run the tests**

Run: `pnpm test --selectProjects web-lib apps/web/lib/__tests__/text-blocks.test.ts && pnpm check-types`
Expected: PASS.

- [ ] **Step 5: Docs and commit**

Extend the card-preview bullet in `.claude/rules/web-ui.md`: "A heading marker goes, but `C#` keeps its `#`. HTML tags go and block tags leave a space; `<3` and `<a@b.test>` are not tags. Setext underlines go." Extend the 2026-12-10 deviations row that names `previewText`.

```bash
git add apps/web/lib/text-blocks.ts apps/web/lib/__tests__/text-blocks.test.ts .claude/rules/web-ui.md docs/upstream-review/deviations.md
git commit -m "fix(web): keep C# in card previews, drop HTML tags and setext underlines"
```

---

### Task 3: Never end a `searchJobs` excerpt inside a link (F3)

**Files:**
- Modify: `packages/ai/src/tools/search-jobs.ts:204-207`
- Test: `packages/ai/src/tools/search-jobs.test.ts`

The excerpt stays Markdown, because it feeds both the model and the chat's job cards:
- The card runs `previewText` on it (`job-card.tsx:438`), and a second pass over text that is already plain loses its escapes.
- Its length feeds the card's legitimacy hint (`legitimacy.ts:38`, "thin" under 300).

The model doesn't need the URLs: each result already carries `jobUrl`, `applyUrl` and `companyUrl`. So the only change is that, after the 300-character cut, an image or link the cut left unfinished is dropped.

- [ ] **Step 1: Make the test's database mock return rows**

Today the mock resolves `[]` for both queries (`search-jobs.test.ts:16`), and the file only inspects WHERE clauses.
- Add `let mockRows: unknown[] = [];` beside `mockWheres`, make line 16 resolve `mockRows`, and reset it where `mockWheres` is reset.
- The count query gets the same rows and reads `undefined ?? 0`, which is harmless.
- Read results with the file's own `runTool(searchJobsTool, { limit: 25, offset: 0 })` call, and check `.jobs[0].description`.

- [ ] **Step 2: Write the failing tests**

```ts
it("never ends an excerpt inside a link", async () => {
  mockRows = [row({ description: "x".repeat(280) + " see [Acme](https://acme.test/about) and more " + "y".repeat(100) })];
  const d = (await runTool(searchJobsTool, { limit: 25, offset: 0 })).jobs[0].description;
  expect(d.endsWith("...")).toBe(true);
  expect(d.slice(0, -3)).not.toMatch(/\[[^\]]*$|\]\([^)]*$/);
});
it("keeps a description with no link at the cut as before", async () => {
  // "z".repeat(400) -> "z".repeat(300) + "..."; "**Remote** role" -> "**Remote** role"; null -> null
});
```

`row(...)` builds a minimal row with the fields `search-jobs.ts` maps (follow its `results.map` at line 200). Keep the helper local to the test.

- [ ] **Step 3: Run them to see the link case fail**

Run: `pnpm test --selectProjects ai packages/ai/src/tools/search-jobs.test.ts`
Expected: FAIL on the link case only.

- [ ] **Step 4: Implement**

After `substring(0, 300)`, apply `.replace(/!?\[[^\]]*(?:\]\([^)]*)?$/, "")` before adding `"..."`. Checked by running it: `"see [Acme](https://acme.te"` → `"see "`, `"see [Ac"` → `"see "`, `"ok [a](b) done"` unchanged. Descriptions of 300 characters or fewer are untouched.

- [ ] **Step 5: Run the tests**

Run: `pnpm test --selectProjects ai packages/ai/src/tools/search-jobs.test.ts && pnpm check-types`
Expected: PASS.

- [ ] **Step 6: Docs and commit**

Add a line to `.claude/rules/ai-chat.md` under "Canvas sync": "`searchJobs` sends a 300-character Markdown excerpt that never ends inside a link or image. The chat's job cards render the same excerpt through `previewText`, so it stays Markdown, not plain text (2026-12-10)." Add a deviations row.

```bash
git add packages/ai/src/tools .claude/rules/ai-chat.md docs/upstream-review/deviations.md
git commit -m "fix(ai): never end a searchJobs excerpt inside a link"
```

---

### Task 4: Render Markdown in the job detail panel (F1)

**Files:**
- Modify: `apps/web/components/canvas/job-detail-panel.tsx:421-437` (the prose block is 423-432)
- Maybe modify: `apps/web/components/jobs/job-description.tsx` (an optional `className`)

**Interfaces:**
- Consumes: `JobDescription({ content }: { content: string })`. If Step 2 shows the panel needs it, this becomes `JobDescription({ content, className }: { content: string; className?: string })`, with `className` merged through `cn` from `@ever-hust/ui/lib/utils`.

The panel is loaded only through `dynamic(..., { ssr: false })` at `dashboard/page.tsx:58`. So react-markdown, remark-gfm, rehype-raw and rehype-sanitize join a lazy client chunk; today only the server-rendered job page imports them.

- [ ] **Step 1: Replace the paragraph split**

In the `{job.description ? (…) : …}` branch, render `<JobDescription content={job.description} />` in place of the `<div className="prose prose-sm max-w-none …">` that splits on blank lines. Keep the empty-description branch.

- [ ] **Step 2: Write an E2E spec with a Markdown and HTML description, and run it**

Create `tests/e2e/authed/job-detail-panel.authed.spec.ts`, importing `db` and `jobs` from `@ever-hust/db` the way `saved-evaluation.authed.spec.ts:3` does.
- In `beforeAll`, save the description of `seededJobIds()[0]` and set it to:
  `"## About\n**Acme** builds [tools](https://acme.test).\n\n- Go\n- Rust\n\n<p>HTML <b>part</b></p><script>window.__xss=1</script>"`
- In `afterAll`, restore the saved description.
- Inside `retryOnceAfterRateLimit`: open `/dashboard`, find that job's card, and click its `View <title> details` button (`job-card.tsx:243`; the dashboard opens the panel through `handleViewDetails`, `dashboard/page.tsx:261`).
- Expect inside the dialog:
  - a heading "About";
  - a link named "tools" with `target="_blank"`;
  - list items "Go" and "Rust";
  - no `script` element;
  - no visible `**` or `](`;
  - `window.__xss` undefined.

If the dashboard doesn't list the seeded job without a search, type its title into the canvas filter first.

Run: `mise x conda:postgresql@18.7 -- scripts/e2e-local.sh tests/e2e/authed/job-detail-panel.authed.spec.ts`
Expected: FAIL before Step 1 (raw `**` shows, no link), PASS after it. Run it once with Step 1 stashed to see the failure.

Also look at the panel in the Playwright trace or a headed run at 1280 px and 375 px. `JobDescription` is `prose-sm sm:prose-base` without `max-w-none`. If that caps the width at 65ch, or enlarges the text inside the `max-w-2xl` dialog, add the `className` prop and pass `"max-w-none sm:prose-sm"` from the panel.

- [ ] **Step 3: Checks**

Run: `pnpm check-types && pnpm lint && pnpm test --selectProjects web-lib`
Expected: PASS.

- [ ] **Step 4: Docs and commit**

Add a line to `.claude/rules/web-ui.md`: "The job detail panel renders the description with `JobDescription`, as the job page does. Its own paragraph split showed Markdown raw (2026-12-10). Test: `tests/e2e/authed/job-detail-panel.authed.spec.ts` (an E2E spec, because the panel fetches its job in an effect)." Add a deviations row.

```bash
git add apps/web/components tests/e2e/authed/job-detail-panel.authed.spec.ts .claude/rules/web-ui.md docs/upstream-review/deviations.md
git commit -m "fix(web): render Markdown in the job detail panel"
```

- [ ] **Live (after the release):** on `/dashboard`, open the detail panel of a Himalayas or Jobicy job (their descriptions link company names). Pass: links render as links, with no `[`, `](` or `**` showing.

---

### Task 5: Keep the Jobs page filters when coming back (F4)

**Files:**
- Modify: `apps/web/lib/stores/job-store.ts` (`useJobListModeStore`, added in `c5692ad`), `apps/web/app/(dashboard)/jobs/page.tsx:34,199-203`
- Create: `tests/e2e/authed/jobs-filters.authed.spec.ts`

**Interfaces:**
- Produces: the store is renamed `useJobListStore` (section comment "Jobs List Store") and gains `filters: JobFilters` (default `{}`) and `setFilters(filters: JobFilters): void`. `JobFilters` is imported as a type from `@/components/canvas/filter-bar`. Update the store's one importer.

What restoring `filters` does and doesn't touch:
- The filter bar seeds its keyword and location inputs from `filters` on mount (`filter-bar.tsx:47-48`), so restoring `filters` is enough.
- Its Advanced panel reopens collapsed; the badge still shows the count.
- `shouldApplyReload` compares filters by identity. The store keeps the same object, so that check still works.
- `/dashboard` keeps its own filters in `useCanvasSync` and is unaffected.
- Sign-out is a full page load, so no state crosses users.

- [ ] **Step 1: Write the failing E2E spec**

Copy `titleOf` (local to `saved-evaluation.authed.spec.ts`) into the new file, with the same imports (`test`/`expect` from `../helpers/rate-limit`, `seededJobIds`). Run the flow inside `retryOnceAfterRateLimit`, checking each control is visible first:
1. `page.goto("/jobs")`.
2. Fill `getByRole("textbox", { name: "Search jobs by keyword" })` with the full title of `seededJobIds()[0]`.
3. Wait for `/Showing [\d,]+ of [\d,]+ jobs/` and store that text.
4. Click `getByRole("button", { name: \`View ${title} details\` })`.
5. Click the Breadcrumb nav's "Jobs" link.
6. Expect the textbox to have the title as its value, and the count text to equal the stored one.

Waiting for the count covers the 300 ms debounce. A retry is safe: `page.goto` is a full load and resets the store.

- [ ] **Step 2: Run it to see it fail**

Run: `mise x conda:postgresql@18.7 -- scripts/e2e-local.sh tests/e2e/authed/jobs-filters.authed.spec.ts`
Expected: FAIL; the textbox is empty after coming back.

- [ ] **Step 3: Implement**

`jobs/page.tsx` reads `filters` and `setFilters` from the store in place of `useState<JobFilters>({})`. `handleFiltersChange` keeps resetting `pageRef` and aborting Load more, then calls `setFilters`; its deps become `[setFilters]`.

- [ ] **Step 4: Run the specs and the suite**

Run the Step 2 command, then the same for `tests/e2e/authed/saved-evaluation.authed.spec.ts`. Then run `pnpm check-types && pnpm lint && pnpm test --selectProjects web-lib`.
Expected: PASS.

- [ ] **Step 5: Docs and commit**

Update the `useJobListModeStore` line in `.claude/rules/web-ui.md`: the new name, filters kept too, and the Advanced panel reopening collapsed. Update the 2026-12-10 Jobs page deviations row.

```bash
git add apps/web/lib/stores/job-store.ts "apps/web/app/(dashboard)/jobs/page.tsx" tests/e2e/authed/jobs-filters.authed.spec.ts .claude/rules/web-ui.md docs/upstream-review/deviations.md
git commit -m "fix(web): keep the Jobs page filters when coming back"
```

---

### Task 6: Give the Best for me toggle one accessible name (F5)

**Files:**
- Modify: `apps/web/components/canvas/jobs-canvas.tsx:196-205`
- Test: `tests/e2e/authed/saved-evaluation.authed.spec.ts:81,96`

A toggle button keeps one name and reports its state with `aria-pressed`. Today the name flips to "Sort by most recent" while pressed. Nothing else uses either label: only `jobs-canvas.tsx:199-200` and the spec's lines 81 and 96.

- [ ] **Step 1: Change the spec first**

Both lookups use `page.getByRole("button", { name: "Best for me", exact: true })`: line 81 before the click, and line 96 expecting `aria-pressed` to be `"true"`. Add one assertion before the click: `toHaveAttribute("aria-pressed", "false")`.

- [ ] **Step 2: Run it to see it fail**

Run: `mise x conda:postgresql@18.7 -- scripts/e2e-local.sh tests/e2e/authed/saved-evaluation.authed.spec.ts -g "Best for me"`
Expected: FAIL; no button is named exactly "Best for me".

- [ ] **Step 3: Implement**

Delete the button's `aria-label`, so its visible text names it (the icon is `aria-hidden`). Keep `aria-pressed` and `title`. Replace the no-op ternary `{sortMode === "best_for_me" ? "Best for me" : "Best for me"}` with the plain text.

Run: `git grep -n -E "Sort by (best fit for me|most recent)" -- apps tests`
Expected: no output.

- [ ] **Step 4: Run the spec and checks**

Run the Step 2 command without `-g`, then `pnpm lint`.
Expected: PASS.

- [ ] **Step 5: Docs and commit**

Add to the Jobs page store line in `.claude/rules/web-ui.md`: "The Best for me button is named by its text in both states; `aria-pressed` carries the state." Add a deviations row.

```bash
git add apps/web/components/canvas/jobs-canvas.tsx tests/e2e/authed/saved-evaluation.authed.spec.ts .claude/rules/web-ui.md docs/upstream-review/deviations.md
git commit -m "fix(web): give the Best for me toggle one accessible name"
```

---

### Task 7: Close the breadcrumb gaps on touch screens; format the admin users count (F6, F7)

**Files:**
- Modify: `apps/web/components/shared/breadcrumbs.tsx`, `apps/web/app/(admin)/admin/users/page.tsx:155`

The 44 px minimum comes from `globals.css` (`@media (pointer: coarse)` on `a`), and the tap area must stay. Keep the box, but take its spare width out of the layout:
- The home link (a 12 px icon in a 44 px box) gets `justify-center pointer-coarse:-mx-4`. Its box overhangs 16 px on each side, and the icon sits where it does on desktop.
- The section link gets `justify-center`. Labels of 44 px or more are unaffected. "Jobs" (about 27 px) comes out at roughly 8 px either side; that is estimated, not measured.

- [ ] **Step 1: Measure before**

On the live job page at 375 px with touch emulation, record the left x of the home icon, the first chevron, the "Jobs" text and the second chevron. Use the JavaScript probe from the v0.3.27 check, extended to report `x`.

- [ ] **Step 2: Implement both changes**

On the admin users page, line 155, the three numbers use `toLocaleString()`, as `admin/jobs/page.tsx:137` does.

- [ ] **Step 3: Measure after**

Measure in a local build, or on the live page with the equivalent inline styles injected: `justify-content:center; margin-inline:-16px` on the home link, and `justify-content:center` on the section link. Injecting the class measures nothing, because the live CSS has no `pointer-coarse:` rule.

Pass:
- Each gap between an icon or text and the next chevron is at most 12 px.
- The home icon's left x is within 2 px of its desktop position.
- Every link is still at least 44 × 44 px.
- Vertical centres stay within 1 px.

If the home link's overhang covers another control, drop the negative margin and accept the gap.

- [ ] **Step 4: Checks, docs and commit**

Run: `pnpm lint && pnpm check-types`.

In `.claude/rules/web-ui.md`:
- Extend the touch-target line: "An icon-only link also takes its spare width out of the layout (`pointer-coarse:-mx-4`), so its box doesn't push its neighbours."
- Extend the job-count line with the admin users list.

Extend the 2026-12-10 breadcrumb deviations row with both changes.

```bash
git add apps/web/components/shared/breadcrumbs.tsx "apps/web/app/(admin)/admin/users/page.tsx" .claude/rules/web-ui.md docs/upstream-review/deviations.md
git commit -m "fix(web): close the breadcrumb gaps on touch screens, format the admin users count"
```

---

### Task 8: Server presets for regional Yahoo, AOL and Fastmail (F9)

**Files:**
- Modify: `apps/web/lib/mail.ts` (`DOMAIN_PRESETS` 51-61, `knownPort` 75-81, `detectMailPreset` 93-110), `apps/web/components/inbox/inbox-connect.tsx` (`PROVIDER_HELP`, around line 25)
- Test: `apps/web/lib/__tests__/mail-detect-preset.test.ts`

- [ ] **Step 1: Probe the real servers first**

Each of these should complete a handshake under `openssl s_client -connect <host:port> -brief </dev/null`: `imap.mail.yahoo.com:993`, `smtp.mail.yahoo.com:465`, `imap.aol.com:993`, `smtp.aol.com:465`, `imap.fastmail.com:993`, `smtp.fastmail.com:465`. Then confirm each provider's hosts, ports and app-password support on its own help page, and record each URL in the commit message. Drop any provider you can't confirm.

Yahoo Japan (`yahoo.co.jp`) is a separate service with its own servers, so it must not get the Yahoo preset. Fastmail also issues `fastmail.fm` addresses.

- [ ] **Step 2: Write the failing tests**

The test file builds MX stubs with `mx(...hosts)` and keeps preset constants locally (`ICLOUD`, `GMAIL`). Add local `YAHOO`, `AOL` and `FASTMAIL` constants the same way.

```ts
expect(await detectMailPreset("a@yahoo.co.uk", mx())).toEqual(YAHOO);
expect(await detectMailPreset("a@yahoo.fr", mx())).toEqual(YAHOO);
expect(await detectMailPreset("a@aol.com", mx())).toEqual(AOL);
expect(await detectMailPreset("a@fastmail.com", mx())).toEqual(FASTMAIL);
expect(await detectMailPreset("a@fastmail.fm", mx())).toEqual(FASTMAIL);
expect(await detectMailPreset("a@yahoo.co.jp", mx())).toBeNull();
expect(await detectMailPreset("a@yahoo.example.com", mx())).toBeNull();
```

Also add a `knownPort` case: `knownPort("smtp.aol.com", "smtp")` returns `465`.

- [ ] **Step 3: Run them to see them fail**

Run: `pnpm test --selectProjects web-lib apps/web/lib/__tests__/mail-detect-preset.test.ts`
Expected: FAIL on the positive cases and the `knownPort` case.

- [ ] **Step 4: Implement**

- Add `AOL` and `FASTMAIL` presets, and their domains to `DOMAIN_PRESETS` (`aol.com`, `fastmail.com`, `fastmail.fm`).
- Add both presets to `knownPort`'s list.
- In `detectMailPreset`, before the MX fallback, give the Yahoo preset to a domain matching `/^yahoo\.(?:com?\.)?[a-z]{2}$/`, except `yahoo.co.jp`.
- In `inbox-connect.tsx`, add AOL and Fastmail rows to `PROVIDER_HELP`, with the app-password links from Step 1. That alone hides the "Your own domain?" hint for them, because the hint shows only when no `PROVIDER_HELP` row matched (line 131). Change nothing else there.
- `mail-host-guard.ts` is unaffected: 993 and 465 are allowed ports, and the hosts are public.

- [ ] **Step 5: Run the tests, docs and commit**

Run: `pnpm test --selectProjects web-lib && pnpm check-types`. Extend "Inbox mailbox connect" in `.claude/rules/auth-guests.md` and its deviations row.

```bash
git add apps/web/lib/mail.ts apps/web/lib/__tests__/mail-detect-preset.test.ts apps/web/components/inbox/inbox-connect.tsx .claude/rules/auth-guests.md docs/upstream-review/deviations.md
git commit -m "fix(web): server presets for regional Yahoo, AOL and Fastmail"
```

---

### Task 9: Give `/dashboard` its phone strip back (F10), owner review required

**Moved out of this plan (owner, 2026-12-10).** The prototypes showed the strip is permanent on every dashboard page, not only `/dashboard` (`<main>` is `overflow-hidden` with `pt-16` on `/jobs`, a job page, `/profile` and `/settings`). Neither A nor B fixes the other pages, so the owner chose an in-flow phone top bar for every page instead: `docs/superpowers/plans/completed/2026-12-10-phone-top-bar.md`. The measurements are in its Background section. The steps below are kept as history.

**Files:**
- Modify (depending on the chosen option): `apps/web/app/(dashboard)/dashboard/page.tsx` (its root at line 267), maybe `apps/web/components/layout/chat-shell.tsx`

The menu button (`sidebar.tsx:690`, `fixed left-3 top-3`, 44 px) needs clear space wherever it sits. The shared `app/(dashboard)/layout.tsx:31` gives every dashboard page `pt-16 md:pt-0` and can't tell which page it renders, so any per-page change happens in the page itself. On `/dashboard`, `<main>` is `overflow-hidden`, so the strip never scrolls away.

- [ ] **Step 1: Prototype two options at 375 × 812 with touch emulation**

  - A. The dashboard root takes `-mt-16 md:mt-0`, and its first row (the chat header or canvas toolbar) takes `pl-14`, so that row sits beside the button instead of below it.
  - B. Keep the strip, and move the canvas's own controls (the job-list header) into it, beside the button.

For each, measure the job list's visible height with an evaluation overlay open, check that the button covers no control, and take a screenshot.

- [ ] **Step 2: Owner review**

Show both screenshots and the heights to the owner, and implement only the option they pick. If neither clearly beats today, close the task and record the measurements in `web-ui.md`.

- [ ] **Step 3: Implement, check, docs and commit**

Check in Chromium at 375 px and 1280 px (no unit test: it is layout). Update the `pt-16` line in `.claude/rules/web-ui.md` and the 2026-12-10 deviations row that names it.

```bash
git commit -m "fix(web): give /dashboard its phone strip back"
```

---

### Task 10: Release v0.3.29

- [ ] Whole-change review: one fresh reviewer (Opus, high) on `git diff c5692ad..HEAD`. Fix the Critical and Important findings, and record which Minors were applied.
- [ ] Local checks:
  - `pnpm lint && pnpm check-types && pnpm test` (all projects).
  - `mise x conda:postgresql@18.7 -- scripts/e2e-local.sh` on `tests/e2e/authed/saved-evaluation.authed.spec.ts`, `tests/e2e/authed/jobs-filters.authed.spec.ts`, `tests/e2e/authed/job-detail-panel.authed.spec.ts` and `tests/e2e/authed/chat-canvas-sync.authed.spec.ts` (Task 3 changes what chat cards receive).
- [ ] Owner's yes to push. Then CI must be green on the head commit (`gh run list --workflow ci.yml --event push --commit <sha>`), end-to-end tests included.
- [ ] Owner's yes to tag. Tag with `git tag -s v0.3.29 <sha> -m "v0.3.29: …"`, push the tag, and wait for `release-image.yml`. Then read the three digests (`docker buildx imagetools inspect ghcr.io/jrmatherly/assay-<web|migrate|docs>:0.3.29 --format '{{json .Manifest.Digest}}'`).
- [ ] Send the deploy request to the current home-cluster coordinator, with the digests and the owner's words quoted. Expect migrate "No changes detected", since nothing in this plan changes the schema. Send the washplant coordinator the same release news.
- [ ] Live checks on `https://assay.matherly.net`:
  - `/api/health` reports the tagged commit.
  - Task 4's live check passes.
  - A card preview of a job listing C# shows "C#".
  - Filters survive a job round trip.
  - The Best for me button is named "Best for me" in both states (accessibility tree).
  - The breadcrumb gaps at 375 px meet Task 7's bar.
  - Each task that landed passes its own check.
- [ ] Set **Status** to "Finished", with the release and date. Move this plan to `docs/superpowers/plans/completed/` and fix every `git grep` hit on the old path, all in one commit.

---

## Not in this plan (blocked or the owner's call)

| Item | Waits on |
|---|---|
| Non-US jobs in the US list (e.g. a Portuguese Thomson Reuters posting) | The G13 report from home-cluster, ~2026-12-15 19:20 UTC; then drop mode and the G14 purge, each with the owner's go |
| Best for me speed (~345 ms against a 300 ms budget, accepted for now): ignore location parts equal to the market; R19 (drop the no-side-row fallback) | The G13 report, then the owner's pick. Time any candidate read-only on the production primary first |
| Dice deferred edge cases (an HTML-fallback copy rewriting a taken-over row; the id tie-break's collation) | The ~2026-12-15 Dice recount |
| Coming back to Jobs reloads from page 1 (Load more and the scroll position are lost) | No report of harm. Reopen if users page deep and return often. It needs the loaded pages in the store, not just the filters |
| HTML entities (`&amp;`, `&nbsp;`) in card previews | A report of one showing; `decodeHtmlEntities` exists in `@ever-hust/utils` |
| Saved mailboxes on servers without encryption now fail at sync | Intended (v0.3.25 review); no change |
| Browser coverage never checked: Safari, Firefox, the light theme, chat replies, Applications, Settings, Profile. Also signed-in checks of the hybrid badges, the admin job-stats chart, the Profile editors and the Best for me order | The owner's signed-in browser session; a separate check pass, not code |
| D3 live evaluation set | The `ANTHROPIC_API_KEY` repo secret and one ~$0.85 paid run (owner) |
| Free job-board keys (usajobs, careeronestop) | The owner registering for keys |
| iCloud custom-domain mailbox test | The owner's real attempt; record the result in `.claude/rules/auth-guests.md` |

## Review record

One review (Fable, 2026-12-10) of the first draft. Its claims were checked against the code before they were applied.

- **Task 3 redesigned.** The first draft sent the model `previewText` plain text, and moved `previewText` to `@ever-hust/utils` for it. But the chat's job cards run `previewText` on the same excerpt, so a second pass loses escapes, and shorter excerpts trip the legitimacy hint's 300-character "thin" rule. Now the excerpt stays Markdown and only an unfinished trailing link is dropped, and Task 2 edits `previewText` in place.
- **Task 2 tag regex.** The reviewer's proposed regex `<\/?[a-zA-Z][^<>]*>` still deleted `<jobs@acme.test>` and `<https://…>`. The applied one requires whitespace, `/` or `>` after the tag name; checked by running it. Block tags now leave a space, so HTML paragraphs don't join.
- **Task 7.** Centring alone left the home link's gap at about 18 px, and injecting `pointer-coarse:` classes on the live site would measure nothing. Now the home link takes a negative margin, and the live measurement uses inline styles.
- **Task 8.** The Yahoo regex no longer matches `yahoo.co.jp`. `fastmail.fm` and `knownPort` are added. The hint is hidden through `PROVIDER_HELP` rows, not through the server preset.
- **Task 4.** It gets an E2E spec that writes a Markdown and HTML description through `db` (the reviewer pointed out specs can), with an optional `className` prop. The first draft had only a check after release.
- **Smaller fixes:**
  - Task 1 gets its deviations row.
  - Task 5 gets a concrete E2E flow (input name, full title, view-details label) and its `useCallback` deps.
  - Line references are corrected.
  - Task 3's docs move to "Canvas sync".
  - Tasks 6 and 7 get docs steps.
  - Task 9 option A says how a page escapes the shared layout's padding.
  - Task 10 gains the Status line, the chat-canvas spec and the washplant coordinator.

## Execution record (2026-12-10)

Run Native (`superpowers:executing-plans`); the ledger rulings are summarised here.

- Task 4's spec stubs one chat searchJobs reply carrying the seeded job, because `/dashboard` shows its job list only after a chat search. The panel passes `max-w-none sm:prose-sm` (measured 14 px; 16 px without it).
- Task 7 also narrows the chevron margins on touch screens (`pointer-coarse:mx-0.5`) and gives the home link `-ml-4 -mr-3`: the planned classes alone left about 14.5 px around "Jobs". Measured in the local app at 375 px with touch: gaps 6, 10.4 and 10.5 px (were 38 and 23), links 44 × 44, desktop unchanged.
- Task 8's regional Yahoo preset rests on MX records (yahoo.co.uk, .fr, .de and .com.br point at Yahoo's mail hosts; yahoo.co.jp at its own); Yahoo's help page doesn't say. Help links go to AOL's and Fastmail's help articles.
- Whole-change review (Opus, high): no Critical. One Important, fixed in `f245486`: dropping a cut link made long chat excerpts shorter than 300 characters, which a card counts as thin (and, with no salary, a possible ghost job); the excerpt now finishes the link. Deferred Minors: card previews drop generics such as `List<String>`; the block-tag list lacks `pre`, `dt`, `dd`, `hr`, `header` and `article`; an excerpt link whose text holds `\]`, or that closes more than 200 characters after the cut, can stay half; the panel's 14 px text depends on Tailwind's CSS order; a long breadcrumb label sits about 2 px from its chevron on touch screens.
- Found, not in scope: at 375 px the job panel's header and action row overflow the dialog; the Yahoo help link still shows for yahoo.co.jp.
- Local checks on `f245486`'s parent run: lint, check-types, `pnpm test` 5,193 passed; E2E saved-evaluation, jobs-filters, job-detail-panel and chat-canvas-sync passed. `f245486` itself: ai 1,063 passed, check-types and lint clean.

