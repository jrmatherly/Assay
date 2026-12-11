# Phone Top Bar Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Status:** Finished 2026-12-10. Tasks 1–3 done and reviewed (run inline). Released in Assay v0.3.29 (signed tag on `d1b1718`, CI 48656200939 green incl. E2E, release 48658464180), live 22:20 UTC 2026-12-10. Checked live at 375×667 with touch on 2026-12-10; a real phone (`dvh`, iOS Safari toolbars) is the owner's check. Written 2026-12-10, then reviewed once (Fable, medium); see "Review record" and "Execution record".

**Goal:** On phones, replace the floating menu button and the empty 64 px strip above every dashboard and admin page with an in-flow top bar that shows the menu button, the page's title and the page's actions. Size the app shell to the visible screen, and cap the dashboard's overlays lower on phones so the job list stays usable.

**Architecture:** Each sidebar (`Sidebar`, `AdminSidebar`) already owns its phone menu state, button ref and focus return. On phones it now renders its menu button inside a new `MobileTopBar` (a `<header>`, hidden from `md` up) instead of as a fixed button. The layouts stack the bar above `<main>` on phones (`flex-col md:flex-row`) and drop `<main>`'s `pt-16`. A page puts actions in the bar through `TopBarActions`, a portal into the bar's actions slot. The jobs canvas uses it for its count and Compare button, which it hides in place below `md`. The bar's title comes from a pure `pageTitle(pathname)`.

**Tech Stack:** Next.js 16 App Router, React 19 (`createPortal`), Tailwind 4.1 (`h-dvh`, `md:` breakpoint at 768 px), Jest (ts-jest, Node), Playwright.

**Spec:** No separate spec. The requirements are the owner's choice on 2026-12-10 ("option C"), the measurements and research in Background below, and the follow-ups plan's F10 (`docs/superpowers/plans/completed/2026-12-10-ui-review-follow-ups.md`, Task 9).

## Background (measured 2026-12-10)

- **The strip is on every page.** At 375 px, `<main>` has `padding-top: 64px` and `overflow: hidden` on `/dashboard`, `/jobs`, a job page, `/profile` and `/settings`. Each page scrolls inside its own element below the strip, so the strip never scrolls away. In the admin layout `<main>` scrolls (`overflow-y-auto`), so its strip scrolls away but is still empty.
- **Job list height on `/dashboard`.** These figures are for the visible job list, without an overlay and with one at the 60vh cap. The overlay was simulated.

  | Phone | Today | Count and Compare in the strip |
  |---|---|---|
  | 375×667 | 384 / −16 px | 432 / 32 px |
  | 360×780 | 497 / 29 px | 545 / 77 px |
  | 375×812 | 529 / 42 px | 577 / 90 px |
  | 430×932 | 637 / 78 px | 685 / 126 px |

  With an evaluation open on a 375×667 phone, none of the list shows today.
- **Guidance.**
  - WCAG 2.2's Understanding Reflow says it is "strongly suggested" that navigation be statically positioned at small viewport sizes (checked on w3.org).
  - Material 3's small top app bar is 64 dp, with the navigation icon on the left, a title, and actions on the right.
  - Apple's guidelines put a short title and one trailing primary action in the bar, and never the app name.
  - `h-screen` is `100vh`, which is taller than the visible area while a phone browser's toolbars are showing. `dvh` tracks the visible area and is supported from iOS Safari 15.4 and in Chrome for Android.
  - WebKit bug 301994 (safe-area regressions in Home Screen web apps that use `viewport-fit=cover`) is still open, so this plan leaves `viewport-fit` unset.

## Global Constraints

- pnpm only. Run one Jest file as `pnpm test --selectProjects web-lib --testPathPatterns <name>`. A bare path after `--selectProjects` runs the whole project.
- Commit straight to `develop`, one commit per task. Commit, push and tag each need the owner's yes.
- Match the style around each edit; never run `pnpm format` over a whole file.
- Every task that changes an upstream file adds or extends a row in `docs/upstream-review/deviations.md` and a line in `.claude/rules/web-ui.md`, in that task's commit.
- Before pushing a change to what a page shows, search `tests/e2e/` for the text or label and update the specs in the same commit.
- Local E2E: `docker start assay-it-pg`, then `mise x conda:postgresql@18.7 -- scripts/e2e-local.sh <spec> [-g <name>]`. It writes `apps/web/AGENTS.md`: delete it before committing.
- Tailwind emits only classes that appear in source, so measure layout in the local app (Playwright with `hasTouch`/`isMobile`), not by injecting classes on the live site.
- Touch targets stay at least 44 × 44 px (`globals.css` sets this for `a`, `button` and `[role="button"]` on `pointer: coarse`).
- Leave `viewport-fit` and the status-bar style unchanged.
- The bar's title is never the app's name. An unknown path gets no title.

## Review Focus

1. A page with no actions: no empty gap or border artefact on the right of the bar (the slot is `empty:hidden`). Task 1's E2E opens `/profile`.
2. Desktop width (1280 px): the bar is absent and the count and Compare show in the canvas exactly once. Task 2's E2E asserts the count text is visible once in the canvas region.
3. Opening and closing the phone menu: focus goes to the drawer's close button, and back to the bar's menu button after Escape. Task 1's E2E covers this.
4. Compare mode on phones: Compare toggles to Cancel in the bar, and the job cards show their compare checkboxes. Task 2's E2E clicks it.
5. Wide actions at 360 px with a five-digit total: the bar stays one line, 56 px tall, nothing overflows it, and the title keeps some width. Task 2's E2E measures the height, `scrollWidth <= clientWidth` and the title's width at 360 px on `/jobs`.

---

## Landing order

| Task | Commit subject | Depends on |
|---|---|---|
| 1 | `feat(web): an in-flow top bar on phones in place of the floating menu button` | none |
| 2 | `feat(web): show the jobs count and Compare in the phone top bar` | 1 (`TopBarActions`, the bar's slot) |
| 3 | `fix(web): size the app shell to the visible screen, and cap the dashboard overlays lower on phones` | 1 (the layouts' new classes) |
| 4 | Release (with the UI follow-ups' v0.3.29, or after it) | the tasks that landed |

---

### Task 1: The phone top bar and the page title

**Files:**
- Create: `apps/web/lib/page-title.ts`, `apps/web/lib/__tests__/page-title.test.ts`
- Create: `apps/web/components/layout/mobile-top-bar.tsx`
- Modify: `apps/web/components/layout/sidebar.tsx:684-697` (the fixed button), `apps/web/components/admin/admin-sidebar.tsx:124-136`
- Modify: `apps/web/app/(dashboard)/layout.tsx:28-31`, `apps/web/app/(admin)/layout.tsx:36-41`
- Create: `tests/e2e/authed/mobile-top-bar.authed.spec.ts`

**Interfaces:**
- Produces:
  - `pageTitle(pathname: string): string`.
  - `MobileTopBar({ menuButton, title }: { menuButton: React.ReactNode; title: string })`.
  - `TOP_BAR_ACTIONS_ID = "top-bar-actions"`: the id of the bar's actions slot.
  - `TopBarActions({ children }: { children: React.ReactNode })`: renders `children` into that slot through `createPortal` once the slot exists, and renders nothing before then or when there is no slot.

- [ ] **Step 1: Write the failing unit test**

```ts
describe("pageTitle", () => {
  it.each([
    ["/dashboard", "Dashboard"], ["/jobs", "Jobs"], ["/jobs/3560", "Job"], ["/companies/acme", "Company"],
    ["/inbox", "Inbox"], ["/applications", "Applications"], ["/favorites", "Saved Jobs"], ["/alerts", "Alerts"],
    ["/profile", "My Profile"], ["/settings", "Settings"], ["/settings/api-docs", "Settings"], ["/account", "Account"],
    ["/subscriptions", "Subscriptions"], ["/organizations", "Organizations"], ["/organizations/42", "Organizations"],
    ["/referral", "Referral Program"], ["/developer", "Developer API"],
    ["/admin", "Admin"], ["/admin/users", "Admin · Users"], ["/admin/jobs", "Admin · Jobs"],
    ["/admin/analytics", "Admin · Analytics"], ["/admin/branding", "Admin · Branding"], ["/admin/ai-config", "Admin · AI Config"],
  ])("%s is %s", (path, title) => expect(pageTitle(path)).toBe(title));
  it("gives an unknown path no title", () => {
    expect(pageTitle("/nowhere")).toBe("");
    expect(pageTitle("/")).toBe("");
  });
});
```

- [ ] **Step 2: Run it to see it fail**

Run: `pnpm test --selectProjects web-lib --testPathPatterns page-title`
Expected: FAIL, because the module does not exist.

- [ ] **Step 3: Implement `pageTitle` in `apps/web/lib/page-title.ts`**

Use one literal table keyed by the first path segment, plus `/jobs/<id>` → "Job" and an admin table (`/admin/<section>` → `Admin · <label>`). The labels match the sidebars' nav labels ("My Profile", "Saved Jobs"), copied as literals: `page-title.ts` imports nothing from `components/`, since `adminNavItems` is not exported and `admin-sidebar.tsx` is a client component the Node Jest project shouldn't load. Run Step 2's command. Expected: PASS.

- [ ] **Step 4: Write the failing E2E spec**

`tests/e2e/authed/mobile-top-bar.authed.spec.ts`:
- Imports `test`/`expect` from `../helpers/rate-limit`, uses `retryOnceAfterRateLimit`, and sets `PAGE_FLOW_TEST_TIMEOUT_MS`.
- It runs in a context with `viewport: { width: 375, height: 667 }`, `hasTouch: true`, `isMobile: true` and the authed storage state, as `test.use({...})`.

1. `/jobs`:
   - `page.locator("header").filter({ has: menu })`, where `menu = page.getByRole("button", { name: "Open navigation menu" })`, is visible and contains the text "Jobs".
   - The header's bounding box bottom is ≤ the top of `#main-content`'s bounding box.
   - `#main-content` has computed `padding-top` `"0px"`.
   - The menu button is at least 44 × 44.
2. Click the menu button. `page.getByRole("button", { name: "Close navigation menu" })` is focused. Press Escape. The menu button is focused.
3. `/profile`: the header contains "My Profile".

Run: `mise x conda:postgresql@18.7 -- scripts/e2e-local.sh tests/e2e/authed/mobile-top-bar.authed.spec.ts`
Expected: FAIL, because no `header` contains the menu button.

- [ ] **Step 5: Implement**

- **`MobileTopBar`:**
  - A `<header>` with `flex h-14 shrink-0 items-center gap-2 border-b bg-card px-1.5 md:hidden`.
  - It holds `menuButton`, then the title in a `<span className="min-w-0 flex-1 truncate text-sm font-semibold">`. It is not a heading: pages that have an `h1` keep it in `<main>`, and `/jobs` and `/inbox` have none.
  - Then the slot: `<div id={TOP_BAR_ACTIONS_ID} className="flex min-w-0 items-center gap-1 empty:hidden" />`. It may shrink, so wide actions truncate instead of pushing the title out (Task 2).
- **`TopBarActions`:** finds the slot with `document.getElementById` in an effect, then portals into it. Add the comment `// shortcut: one slot per document, found by id; switch to a context ref if a layout ever renders two bars.`
- **`Sidebar`:**
  - Renders `<MobileTopBar title={pageTitle(pathname)} menuButton={…} />` in place of the fixed button.
  - The button keeps `ref={mobileMenuButtonRef}`, its label, `aria-expanded` and its handler, and drops `fixed left-3 top-3 z-40 shadow-sm`.
  - The focus effect and the drawer are unchanged. The effect already focuses the menu button on first load on phones; this plan keeps that.
- **`AdminSidebar`:** the same, with "Open admin navigation menu".
- **Dashboard layout:**
  - The shell is `flex h-screen flex-col md:flex-row`. Task 3 changes `h-screen`.
  - `<main>` drops `pt-16 md:pt-0` and adds `min-h-0`, so its pages keep scrolling inside it in the column layout.
- **Admin layout:** the same.

Run the Step 4 command, then the existing specs that open dashboard pages: `saved-evaluation`, `jobs-filters`, `job-detail-panel` and `chat-canvas-sync`.
Expected: all PASS.

- [ ] **Step 6: Measure**

At 375 × 667 with touch, in the local app, check `/dashboard`, `/jobs`, a job page, `/profile` and `/settings`:
- The bar is 56 px tall, plus its 1 px border.
- The page's first control starts below it.
- No page shows a second empty strip.

At 1280 px, check that no `header` with the menu button is visible and that the sidebar looks as before. Record the numbers in the commit message.

The admin pages can't be opened locally: the E2E user is not an admin. Record that they share `MobileTopBar` and the layout change, and that they are unchecked in a browser.

- [ ] **Step 7: Checks, docs, commit**

Run: `pnpm check-types && pnpm lint && pnpm test --selectProjects web-lib --testPathPatterns page-title`.

In `.claude/rules/web-ui.md`, replace the `pt-16` line (the one beginning "On phones the sidebar's menu button") with:

> On phones each sidebar renders its menu button inside `MobileTopBar` (`apps/web/components/layout/mobile-top-bar.tsx`): an in-flow 56 px `<header>`, hidden from `md` up, with the button, the page title from `pageTitle` (`apps/web/lib/page-title.ts`, never the app's name) and an actions slot pages fill through `TopBarActions`. The layouts stack it above `<main>` (`flex-col md:flex-row`, `<main>` with `min-h-0`). Why: the fixed button covered page controls, and the 64 px strip that made room for it was permanent and empty on every page (2026-12-10). WCAG's Reflow guidance favours static navigation at small widths. Tests: `page-title.test.ts`, `tests/e2e/authed/mobile-top-bar.authed.spec.ts`.

Replace the deviations row that names `pt-16 md:pt-0` (keep its `previewText` half as its own row):

> | Upstream's phone menu button is `fixed left-3 top-3` over page content | An in-flow `MobileTopBar` holds it, with the page title and an actions slot; `<main>` has no top padding | 2026-12-10 | ADAPT a change to either sidebar's phone button or either layout's shell by hand: keep the bar. | `.claude/rules/web-ui.md` |

```bash
git add apps/web/lib/page-title.ts apps/web/lib/__tests__/page-title.test.ts apps/web/components/layout/mobile-top-bar.tsx apps/web/components/layout/sidebar.tsx apps/web/components/admin/admin-sidebar.tsx "apps/web/app/(dashboard)/layout.tsx" "apps/web/app/(admin)/layout.tsx" tests/e2e/authed/mobile-top-bar.authed.spec.ts .claude/rules/web-ui.md docs/upstream-review/deviations.md
git commit -m "feat(web): an in-flow top bar on phones in place of the floating menu button"
```

---

### Task 2: The jobs count and Compare in the bar

**Files:**
- Modify: `apps/web/components/canvas/jobs-canvas.tsx:175-239` (the count row)
- Modify: `tests/e2e/authed/mobile-top-bar.authed.spec.ts`, `tests/e2e/authed/jobs-filters.authed.spec.ts:26`

**Interfaces:**
- Consumes: `TopBarActions` from Task 1.

Below `md`, the canvas's count text and its Compare button show only in the bar. From `md` up they show only in the canvas. Both copies are in the DOM, and the hidden copy is `display: none`, so it leaves the accessibility tree. The Best for me, Scored only and view-mode controls stay in the canvas. Compare's state stays in `JobsCanvas`, because a portal keeps the React tree.

- [ ] **Step 1: Extend the E2E spec**

In `mobile-top-bar.authed.spec.ts`, add the 375 × 667 case on `/jobs`:
- The header contains `/^[\d,]+ of [\d,]+ jobs$/` (the bar's short form, without "Showing").
- `page.getByRole("region", { name: "Job listings" }).getByText(/Showing/)` is hidden.
- The header's "Enter compare mode" button is visible. Click it: the header shows "Exit compare mode".
- At 360 × 780: the header's height is 56 ± 1 px, its `scrollWidth` is at most its `clientWidth`, and the title span's width is above 0.

In a second `test.describe` at 1280 × 800, on `/jobs`:
- No visible header contains "Open navigation menu".
- The canvas region's "Showing" text is visible.

Run the spec. Expected: FAIL on the header count.

- [ ] **Step 2: Implement**

- Make the count and Compare one component, `JobsCountAndCompare({ inBar }: { inBar: boolean })`, local to `jobs-canvas.tsx`, so the two copies can't drift.
  - The count `<p>` carries `aria-live="polite" aria-atomic="true"`. Remove both attributes from the row's `<div>`, so each copy has one live region and the hidden one is silent.
  - `inBar`: the count reads "{shown} of {total} jobs" (no "Showing") with `truncate`, and the wrapper is `min-w-0`. Otherwise the text is as today.
  - Compare's handler, `aria-pressed` and labels are unchanged.
- In the row, render `<JobsCountAndCompare inBar={false} />` inside a `hidden md:contents` wrapper. In `<TopBarActions>`, render `<JobsCountAndCompare inBar />`.

`jobs-filters.authed.spec.ts:26` reads the count with `page.getByText`. Scope it to `page.getByRole("region", { name: "Job listings" })`, so a hidden second copy can never make it ambiguous.

- [ ] **Step 3: Run the specs**

Run `mobile-top-bar`, `jobs-filters`, `chat-canvas-sync` and `saved-evaluation`. Expected: PASS.

- [ ] **Step 4: Measure**

On `/dashboard` at 375 × 667, after a stubbed chat search (as `job-detail-panel.authed.spec.ts` does), record the job list's visible height. Record the number in the commit message. Background's 432 px came from a simulated layout (a 64 px strip, and the whole row moved), so it is a reference, not a pass mark.

- [ ] **Step 5: Checks, docs, commit**

Run: `pnpm check-types && pnpm lint`.

Add to the new `MobileTopBar` rule line: "The jobs canvas puts its count and Compare there below `md` (`JobsCountAndCompare`, rendered twice, one copy hidden per width)."

Extend the deviations row from Task 1.

```bash
git add apps/web/components/canvas/jobs-canvas.tsx tests/e2e/authed/mobile-top-bar.authed.spec.ts tests/e2e/authed/jobs-filters.authed.spec.ts .claude/rules/web-ui.md docs/upstream-review/deviations.md
git commit -m "feat(web): show the jobs count and Compare in the phone top bar"
```

---

### Task 3: The visible-screen shell and the phone overlay cap

**Files:**
- Modify: `apps/web/app/(dashboard)/layout.tsx:28`, `apps/web/app/(admin)/layout.tsx:36` (`h-screen` → `h-dvh`)
- Modify: `apps/web/app/(dashboard)/dashboard/page.tsx:270` (`max-h-[60vh]` → `max-h-[40dvh] md:max-h-[60vh]`)

This is layout with no unit test, so each change has a measured bar instead.

- [ ] **Step 1: Measure before**

At 375 × 667 with touch, on `/dashboard`, stub one chat search, then insert a tall element into the overlay region, as the Background measurement did. Record the job list's visible height. Expected: about 32 px after Task 2.

- [ ] **Step 2: Implement both class changes**

`git grep -n "h-screen" -- "apps/web/app/(dashboard)" "apps/web/app/(admin)"` should then show neither layout.

- [ ] **Step 3: Measure after**

Pass:
- The job list shows at least 120 px with the overlay at its cap at 375 × 667.
- At 1280 × 800 the overlay cap is still 60% of the height (480 px).
- The shell's height equals `innerHeight` at both sizes.
- Record the job list's height at 667 × 375 (landscape, below `md`, so it gets the bar) with the overlay open. Landscape is not a pass mark (see "Not in this plan").

Playwright has no browser toolbars, so the `dvh` gain itself can't be measured here. It is checked on the live site in Task 4.

- [ ] **Step 4: Checks, docs, commit**

Run: `pnpm lint && pnpm check-types`, then the `mobile-top-bar` and `chat-canvas-sync` specs.

In `web-ui.md`:
- In the overlay line, replace `max-h-[60vh]` with "`max-h-[40dvh] md:max-h-[60vh]` (at 60vh an open evaluation hid the whole job list on a 375×667 phone)".
- Replace "Every ancestor up to `h-screen`" with "Every ancestor up to the `h-dvh` shell".
- Add: "The dashboard and admin shells are `h-dvh`, not `h-screen`: `100vh` counts the area under a phone browser's toolbars, so the bottom of the page sat under them."

Add a deviations row.

```bash
git add "apps/web/app/(dashboard)/layout.tsx" "apps/web/app/(admin)/layout.tsx" "apps/web/app/(dashboard)/dashboard/page.tsx" .claude/rules/web-ui.md docs/upstream-review/deviations.md
git commit -m "fix(web): size the app shell to the visible screen, and cap the dashboard overlays lower on phones"
```

---

### Task 4: Release and live checks

- [ ] Whole-change review: one fresh reviewer (Opus, high) on this plan's commits. Fix the Critical and Important findings, and record which Minors were applied.
- [ ] Local checks: `pnpm lint && pnpm check-types && pnpm test`, then the E2E specs `mobile-top-bar`, `jobs-filters`, `saved-evaluation`, `job-detail-panel` and `chat-canvas-sync`.
- [ ] The owner's yes to push, then CI green on the head commit. The owner's yes to tag (`git tag -s v0.3.<n> <sha>`), then the release run and its three digests. Send the deploy request to the current home-cluster coordinator and the same news to the washplant coordinator, quoting the owner's words. This can be the same release as the UI follow-ups' v0.3.29 if both are ready.
- [ ] Live checks on `https://assay.matherly.net` at 375 px with touch emulation, and on a real phone if the owner has one to hand:
  - The bar shows on `/dashboard`, `/jobs`, a job page, `/profile` and `/settings`.
  - The menu opens, and focus returns to the button.
  - The count and Compare are in the bar on `/jobs`.
  - On a real phone with the browser toolbar showing, the chat input and the job list's end are reachable on `/dashboard`.
  - At 1280 px the sidebar shows and there is no bar.
- [ ] Set **Status** to "Finished", with the release and date. Move this plan to `docs/superpowers/plans/completed/` and fix every `git grep` hit on the old path, in one commit.

## Not in this plan

| Item | Why |
|---|---|
| Bottom navigation in place of the menu | Bigger product change; the research's NN/g source is from 2016. Reopen if usage shows the menu is missed |
| `viewport-fit=cover` and safe-area padding at the top | WebKit bug 301994 is open; nothing needs it today |
| The job panel's header overflowing the dialog at 375 px | Found in the UI follow-ups run; its own fix |
| Admin pages checked in a browser | No admin user in the E2E seed; they share the bar's code |
| Landscape phones | 812 × 375 is above `md`, so it keeps the desktop sidebar and the 60vh cap; 667 × 375 gets the bar and 40dvh. Both leave little job list with an overlay open. Its own change if users report it |
| The title shown twice on pages with a `PageHeader` (`/profile`, `/settings`) | The bar's title sits right above the page's `h1` on phones. Accepted: the bar keeps the same place on every page. Revisit with the page headers |

## Review record

One review (Fable, medium, 2026-12-10). Each claim was checked against the code before it was applied.

- The bar's actions slot may shrink, and the bar's count is the short form "20 of 64,815 jobs", because at 360 px the full count and Compare left about 15 px for the title. Task 2's E2E now checks for overflow and the title's width.
- `page-title.ts` owns literal labels: `adminNavItems` is not exported, and importing a client component into `lib/` would load it in the Node Jest project.
- One live region per copy (on the count `<p>`), not the row plus a wrapper.
- Task 2's list height is recorded, not a pass mark: Background's number came from a simulated layout.
- `/profile`'s title is "My Profile", matching the nav. The note that every page has an `h1` was wrong (`/jobs` and `/inbox` have none).
- Landscape phones and the doubled title moved into "Not in this plan". A line reference was corrected.
- Confirmed by the reviewer:
  - `ChatProvider` renders no DOM, so the layout's `flex-col` reaches the sidebar's header.
  - No page's height math depends on the strip.
  - On phones the bar is the only top-level `<header>`.
  - `jobs-filters.authed.spec.ts:26` is the only unscoped count locator.

## Execution record

Run inline on 2026-12-10 (the owner chose Native). Commits: `65c15dc` (Task 1), `5e40d98` (Task 2), `a166ae1` (Task 3).

- **Measured** in the local app at 375×667 with touch: the bar is 56 px with its border on `/dashboard`, `/jobs`, a job page, `/profile` and `/settings`, and `<main>` starts at 56 px with no padding. On `/dashboard` after a stubbed search, the job list shows 440 px with no overlay. With an overlay at its cap it shows 40 px at 60vh and 173 px at 40dvh. At 1280×800 there is no bar and the cap is 480 px.
- **Checks:** lint and check-types clean. `pnpm test` 5,221 passed. E2E `mobile-top-bar`, `jobs-filters`, `saved-evaluation`, `job-detail-panel` and `chat-canvas-sync` passed.
- **Rulings:**
  - Task 2 split the count and Compare into `JobsCount` and `CompareToggle`, each rendered in place, instead of one `JobsCountAndCompare`. One wrapper would have moved Compare ahead of Best for me on desktop.
  - The menu button lost its border inside the bar.
  - The bar measures 56 px with its border inside.
- **Whole-change review** (Opus, high): no Critical or Important findings.
- **Second review** (Fable, medium, before the push): no Critical or Important findings. Fixed together with the first review's Minors:
  - The title keeps at least 64 px (`min-w-16`). At 320 px with a five-digit total it had 52.7 px, measured by the spec before the fix.
  - The narrow-width spec stubs a total of 64,815 and runs at 360 and 320 px.
  - The phone spec now leaves `/jobs` by the drawer (a client-side navigation), then checks the empty slot is hidden and Compare is gone. It also checks the cards' compare checkboxes after Compare.
  - The desktop spec checks the slot is hidden and that Compare shows once.
  - On a phone `/dashboard` the view tabs keep to the right (`max-md:ml-auto`). This one was inferred, not measured.
  - The PWA install toast is `role="region"`, not a second `banner`.
  - The `TopBarActions` shortcut comment names the no-bar case.
- **Left as is:**
  - On phones the count and Compare sit in the bar, outside the "Job listings" region. That is intended for a top bar.
  - The offline banner covers the bar while offline, as it covered the old button.
