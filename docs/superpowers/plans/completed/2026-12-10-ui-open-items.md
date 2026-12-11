# UI Open Items Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Status:** Finished 2026-12-10. Tasks 1–12 plus three owner-added fixes (A–C in the Execution record). Released in Assay v0.3.29 (signed tag on `d1b1718`, CI 48656200939 green incl. E2E, release 48658464180), live 22:20 UTC 2026-12-10. Checked live at 375×667 with touch, except the admin analytics charts (needs an admin account). Written 2026-12-10 from four research passes (see Background), each finding checked against the code. Reviewed once (Fable, medium); see "Review record".

**Goal:** Fix the open UI defects found during the follow-ups and phone top bar work, give each phone page one visible title, and turn the deferred signed-in browser checks into E2E specs.

**Architecture:** Small, independent fixes. Each task is one commit with its own test. Two tasks add shared pieces:
- Task 3 adds `YAHOO_MAIL_DOMAIN` (`apps/web/lib/mail-domains.ts`), shared by the server preset and the client help link.
- Task 7 adds `useTopBarTitleStore` (`apps/web/lib/stores/top-bar-store.ts`). Through it, `PageHeader` puts its own title in the phone top bar.

**Tech Stack:** Next.js 16 App Router, React 19, Tailwind 4.1 (`max-md:`, `pointer-coarse:`, arbitrary `[@media(...)]:` variants), zustand 5, tailwind-merge 3.7.3, Jest (ts-jest, Node), Playwright.

**Spec:** No separate spec. The requirements are the owner's choices on 2026-12-10 and the research below:
- the bar shows the page's own heading on PageHeader pages;
- the dashboard heading is hidden on phones;
- the open items listed in the 2026-12-10 session (`.remember/remember.md`, "Found, not in either plan's scope", and the deferred Minors of the two earlier plans).

## Background (researched 2026-12-10)

- **Card previews** (`previewText`, `apps/web/lib/text-blocks.ts:44-45`):
  - `TAG` accepts any tag name, so `"Use List<String> and Promise<void>"` becomes `"Use List and Promise"` (run).
  - The block list lacks `pre`, `dt`, `dd`, `hr`, `header`, `article`, `footer`, `nav`, `aside`, `figure`, `figcaption`, `details`, `summary` and `dl`, so `"<pre>code</pre>text"` becomes `"codetext"` (run).
- **Chat excerpts** (`excerptOf`, `packages/ai/src/tools/search-jobs.ts:30-47`) leave half a link in two cases (run):
  - the link text holds an escaped `\]`;
  - the link closes more than 200 characters after the cut.

  The drop branch can also leave the excerpt under 300 characters, and the chat card then calls the job thin (`apps/web/lib/legitimacy.ts:38`). Task 2 fixes this for links that close. A link that never closes is still dropped and can leave the excerpt short (see "Not in this plan").
- **Panel text size:**
  - `cn` (tailwind-merge 3.7.3) keeps both `sm:prose-base` (from `JobDescription`) and the panel's `sm:prose-sm` (run).
  - The panel shows 14 px only because `sm:prose-sm` comes later in the built CSS.
- **Yahoo help link:** `PROVIDER_HELP`'s `/^yahoo\./` (`apps/web/components/inbox/inbox-connect.tsx:25`) matches `yahoo.co.jp`, which has no preset (read).
- **Job detail panel at 375 px** (`job-detail-panel.tsx`, measured):
  - `DialogContent` is a grid with an auto column. The unwrapped action row needs 475 px, so every section is laid out 475 px wide and clipped.
  - `grid-cols-1` plus `flex-wrap` alone leaves 0 px of the description visible at 320×568. The fix needs the three class changes in Task 5.
- **Breadcrumbs** (`apps/web/components/shared/breadcrumbs.tsx`, measured at 375 px with touch):
  - The gap before a long label is 2 px, and the second chevron shrinks to 6.8 px.
  - On `/companies/<slug>` every gap is 2 px.
  - The "Companies" crumb links to `/companies`, which has no page: `app/(dashboard)/companies/` holds only `[slug]/` (read).
- **Landscape, measured on `/dashboard` with an open overlay:**
  - At 667×375 the job list shows 38 px.
  - A `max-height: 500px` cap of 25dvh gives 94 px.
  - At 812×375 and above, the limit is the canvas width (the chat and sidebar take the rest), which is not in this plan.
- **Title shown twice** (measured, read):
  - 13 routes render `PageHeader`, whose `h1` sits outside the page's scroll container, so it never scrolls away.
  - With the top bar, a phone spends 121 to 145 px of 667 on two title rows that sometimes disagree: bar "Settings" over "API Documentation", bar "Organizations" over an organization's name.
  - Apple's toolbar guidance: leave a redundant bar title empty. Android's M3 app bars show one title that collapses into the bar. WCAG 1.3.1 and 1.4.10 allow a visually hidden heading that stays in the structure.
  - The owner chose: on phones `PageHeader` sends its title to the bar, and its heading becomes visually hidden.
  - On `/dashboard` the heading scrolls away. The owner chose to hide it on phones.
- **Document titles:** Alerts, Account, Subscriptions, Organizations, Referral and Developer API are client pages with no `metadata` and no layout. Their tab title falls back to the dashboard layout's default "Dashboard" (WCAG 2.4.2; read).
- **Signed-in checks:**
  - Already covered: the hybrid badge in unit tests, Best for me's API and SQL order, and part of the Profile editors.
  - Never covered: the admin pages and the job-stats chart. The E2E user is not an admin.
  - `users.role` decides admin (`apps/web/lib/auth-roles.ts`), and only a database write can set it.
  - Rate limits are keyed per user and tier, so a second user has its own budget (read).

## Global Constraints

- pnpm only. Run one Jest file as `pnpm test --selectProjects <project> --testPathPatterns <name>`.
- Commit straight to `develop`, one commit per task. Commit, push and tag each need the owner's yes.
- Match the style around each edit, and never run `pnpm format` over a whole file.
- A task that changes an upstream file adds or extends a row in `docs/upstream-review/deviations.md`, and changes the matching line in `.claude/rules/*.md`, in that task's commit.
- Before changing what a page shows, search `tests/e2e/` for the text and update the specs in the same commit.
- Local E2E:
  - Run `docker start assay-it-pg`, then `mise x conda:postgresql@18.7 -- scripts/e2e-local.sh <spec> [-g <name>]`.
  - The script writes `apps/web/AGENTS.md`. Delete it before committing.
  - On phones the dev-only TanStack devtools button covers "Open chat". Use `dispatchEvent("click")`.
  - There are two `#chat-input` textareas. Use `.filter({ visible: true })`.
- Measure layout in the local app (Playwright `hasTouch`/`isMobile`). Tailwind emits only classes found in source.
- Touch targets stay at least 44 × 44 px.
- Desktop (≥ 768 px) looks the same after every task, unless the task says otherwise.
- Admin E2E code never runs against a database whose host is not `localhost` or `127.0.0.1`.

## Review Focus

1. **Client navigation between two PageHeader pages** (`/profile` to `/settings` through the drawer): the bar shows the new page's title, never the old one's. Task 7's E2E clicks through the drawer.
2. **Client navigation from a PageHeader page to one without** (`/profile` to `/jobs`): the bar falls back to `pageTitle` ("Jobs"). Task 7's E2E covers it.
3. **A long job title and company name at 320 px:** the panel's description and its last line can be reached by scrolling. Task 5's E2E seeds long text and scrolls to the end.
4. **A link at the excerpt cut whose text holds `\]`, or one that closes far away:** no half link, and the excerpt stays at least 300 characters. Task 2 has a test for each.
5. **The admin setup run against a non-local database:** it throws before writing. Task 12's guard has a unit test.

---

## Landing order

| Task | Commit subject |
|---|---|
| 1 | `fix(web): keep generics in job card previews, and space more block tags` |
| 2 | `fix(ai): finish or unwrap links in searchJobs excerpts, escapes included` |
| 3 | `fix(web): show the Yahoo help link only for Yahoo Mail domains` |
| 4 | `fix(web): set the job description's text size by caller, not CSS order` |
| 5 | `fix(web): keep the job detail panel inside the screen on phones` |
| 6 | `fix(web): even breadcrumb gaps on touch screens, and no link to a missing Companies page` |
| 7 | `feat(web): the phone top bar shows the page's own heading` |
| 8 | `fix(web): hide the dashboard heading on phones under the bar title` |
| 9 | `fix(web): give seven dashboard pages their own browser tab title` |
| 10 | `fix(web): lower the dashboard overlay cap on short landscape screens` |
| 11 | `test(e2e): cover hybrid badges, the Profile editors and Best for me order on screen` |
| 12 | `test(e2e): a local-only admin user, and specs for the admin pages and job-stats chart` |
| 13 | Release (owner's call) |

Tasks 1, 2 and 3 are independent. Task 5 follows Task 4 (same file). Task 8 follows Task 7, and Task 11 follows Task 7, which changes `mobile-top-bar.authed.spec.ts`.

---

### Task 1: Card previews keep generics and space block tags

**Files:**
- Modify: `apps/web/lib/text-blocks.ts:44-45`
- Test: `apps/web/lib/__tests__/text-blocks.test.ts`
- Docs: `.claude/rules/web-ui.md` (the `previewText` line: "listed HTML tags go")

- [ ] **Step 1: Write the failing tests** in the `previewText` describe block:

```ts
it("keeps generics", () => {
  expect(previewText("Use List<String>, Map<K, V>, Promise<void> and Array<int>")).toBe("Use List<String>, Map<K, V>, Promise<void> and Array<int>");
  expect(previewText("Optional<Object> Map<String,Object> <T extends X> Vec<u8>")).toBe("Optional<Object> Map<String,Object> <T extends X> Vec<u8>");
});
it("still drops real tags, any case", () => {
  expect(previewText('<a href="x">Acme</a> <img src=x> is <strong>hiring</strong></div>')).toBe("Acme is hiring");
  expect(previewText("<P>Legacy</P><BR>caps")).toBe("Legacy caps");
  expect(previewText('<label>Pay</label> <time>2026</time> <script>x</script><form>f</form>')).toBe("Pay 2026 x f");
});
it("spaces every block tag", () => {
  expect(previewText("<pre>code</pre>text")).toBe("code text");
  expect(previewText("<dl><dt>Role</dt><dd>Go</dd></dl>")).toBe("Role Go");
  expect(previewText("a<hr>b")).toBe("a b");
  expect(previewText("<header>H</header><article>A</article><footer>F</footer>")).toBe("H A F");
  expect(previewText("<nav>n</nav><aside>s</aside><figure>f<figcaption>c</figcaption></figure><details><summary>s</summary>d</details>q")).toBe("n s f c s d q");
  expect(previewText("<table><tr><th>a</th><td>b</td></tr></table>")).toBe("a b");
});
```

- [ ] **Step 2: Run** `pnpm test --selectProjects web-lib --testPathPatterns text-blocks`. Expected: "keeps generics" and "spaces every block tag" FAIL. "still drops real tags, any case" passes today and stays as a guard on the new lists. The existing tests pass.

- [ ] **Step 3: Implement.** Replace `BREAK_OR_BLOCK_TAG` and `TAG` with regexes built from two name lists. Both match case-insensitively, and both keep the existing rule that a name must be followed by whitespace, `/` or `>`.
  - `BLOCK_NAMES` = `address|article|aside|blockquote|caption|center|col|colgroup|dd|details|div|dl|dt|fieldset|figcaption|figure|footer|form|h[1-6]|header|hr|legend|li|main|nav|ol|p|pre|section|summary|table|tbody|td|tfoot|th|thead|tr|ul`. These tags (and `<br>`) leave a space.
  - `INLINE_NAMES` = `a|abbr|b|bdi|bdo|big|button|cite|code|del|dfn|em|font|i|iframe|img|input|ins|kbd|label|mark|q|s|samp|script|small|span|strike|strong|style|sub|sup|svg|time|tt|u|var|wbr`. Tags in neither list (`<o:p>`, custom elements) now stay as text, where today they are stripped. These go with no space.
  - Comment the why in one line: element names only, so generics stay.

- [ ] **Step 4: Run** Step 2's command. Expected: all PASS. Then check the cost: `previewText("<".repeat(200000))` and `previewText("<p".repeat(200000))` each finish in under 50 ms (a temporary `it`, or `pnpm exec tsx -e`).

- [ ] **Step 5: Docs and commit.** Update the rule line. The deviations row for `previewText` gains "tag names from a list, so generics stay". Run `pnpm check-types && pnpm lint`, then commit.

---

### Task 2: searchJobs excerpts finish or unwrap links, escapes included

**Files:**
- Modify: `packages/ai/src/tools/search-jobs.ts:30-47` (`excerptOf` and its doc comment)
- Test: `packages/ai/src/tools/search-jobs.test.ts` (the excerpt describe block, about lines 122-145)
- Docs: `.claude/rules/ai-chat.md` (the excerpt line: "a link that closes beyond that keeps its text")

**Interfaces:** `excerptOf(description: string): string` keeps its signature.

- [ ] **Step 1: Write the failing tests.** Add a helper `const halfLink = /\[(?:\\.|[^\]\\])*$|\]\((?:\\.|[^)\\])*$/;` and apply it to `d.slice(0, -3)`.
  - `"x".repeat(285) + " [Acme \\[EU\\]](https://acme.test/about) " + "y".repeat(100)` gives an excerpt that contains `[Acme \[EU\]](https://acme.test/about)`, has no half link, and is at least 300 characters long.
  - `"x".repeat(275) + " [Acme \\[EU\\]](https://acme.test/about/team) " + "y".repeat(100)` gives an excerpt with no half link that is at least 300 characters long.
  - `"x".repeat(280) + " [Acme Corp](https://acme.test/" + "p".repeat(250) + ") " + "y".repeat(100)` gives an excerpt that contains `Acme Corp y`, does not contain `](`, and is at least 300 characters long. (Ran: 303 characters ending `Acme Corp yyyyyyyyy...`. At 294 the link text alone passes 300, so nothing refills.)
  - A 400-character URL in a link at character 100 gives an excerpt with no `](` that is at least 300 characters long.
  - Guard (passes today): `"x".repeat(280) + " [Acme](https://acme.test/" + "p".repeat(900)` cuts after `](`, and the unclosed link is dropped, leaving no half link. Its excerpt is 284 characters, a known limit (see "Not in this plan").
  - `"x".repeat(290) + " [![logo](https://x.test/l.png)](https://acme.test) " + "y".repeat(100)` keeps `[![logo](https://x.test/l.png)](https://acme.test)` whole.
  - `"[!".repeat(100000)` also finishes in under 50 ms.
  - `"[".repeat(200000)` and `"[a](".repeat(50000)` each finish in under 50 ms.

- [ ] **Step 2: Run** `pnpm test --selectProjects ai --testPathPatterns search-jobs`. Expected: the escape and far-close cases FAIL.

- [ ] **Step 3: Implement.** Walk the description's links with escape-aware regexes, scanning only the first 2,000 characters (the scan bound):
  - `LINK = /!?\[((?:\\.|[^\]\\])*)\]\((?:\\.|[^)\\])*\)/g`
  - `HALF_LINK = /!?\[(?:\\.|[^\]\\])*\]\((?:\\.|[^)\\])*$/`

  Copy text up to each link. A link that the 300-character cut lands in is copied whole if the excerpt stays at or under 500 characters (300 + 200). Otherwise only its text group is copied, and the description after it fills the excerpt back to 300. A linked image (`[![alt](img)](href)`) matches `LINK` only up to `[![alt](img)`. So after copying a link that starts with `[!` whole, also copy a directly following `](…)` tail (sticky `TAIL = /\]\((?:\\.|[^)\\])*\)/y`) when the excerpt stays within 500 characters. Do not nest an image pattern inside `LINK`'s text group: it ran 1.5 s on `"[!".repeat(1000)`.

  After the last link, fill to 300, strip a `HALF_LINK` at the end, and append `"..."`. A description of 300 characters or fewer is returned unchanged. (Ran with the tail: the linked image stays whole, and `"[".repeat(200000)`, `"[a](".repeat(50000)` and `"[!".repeat(100000)` take 10 ms together.)

- [ ] **Step 4: Run** Step 2's command. Expected: PASS, and so do the existing excerpt tests, including "keeps a long description's excerpt at 300 characters or more" and "keeps a bracket that opens no link".

- [ ] **Step 5: Docs and commit.** Update the rule line and the deviations row for the excerpt. Run `pnpm check-types && pnpm lint`, then commit.

---

### Task 3: The Yahoo help link only for Yahoo Mail domains

**Files:**
- Create: `apps/web/lib/mail-domains.ts`
- Modify: `apps/web/lib/mail.ts` (delete `REGIONAL_YAHOO` and its comment at lines 68-69; the Yahoo check at line 109), `apps/web/components/inbox/inbox-connect.tsx:25`
- Test: `apps/web/lib/__tests__/mail-detect-preset.test.ts`
- Docs: `.claude/rules/auth-guests.md` ("Inbox mailbox connect": name `lib/mail-domains.ts`)

**Interfaces:** Produces `export const YAHOO_MAIL_DOMAIN: RegExp` = `/^yahoo\.(?!co\.jp$)(?:com|(?:com?\.)?[a-z]{2})$/`. The module imports nothing: `mail.ts` is server-only (imapflow, nodemailer, `node:dns`), and the client component imports this file.

- [ ] **Step 1: Write the failing test:** `it.each` over `yahoo.com`, `yahoo.co.uk`, `yahoo.fr`, `yahoo.com.br`, `yahoo.com.au` and `yahoo.de` (true), and `yahoo.co.jp`, `yahoo.example.com` and `yahoo.net` (false), against `YAHOO_MAIL_DOMAIN.test`.
- [ ] **Step 2: Run** `pnpm test --selectProjects web-lib --testPathPatterns mail-detect-preset`. Expected: FAIL (the module is missing).
- [ ] **Step 3: Implement.** Create the module with the constant and a one-line comment (Yahoo Japan runs its own servers). `detectMailPreset` uses `YAHOO_MAIL_DOMAIN.test(domain)` in place of `REGIONAL_YAHOO` and the `!== "yahoo.co.jp"` check. The Yahoo row in `PROVIDER_HELP` uses `match: YAHOO_MAIL_DOMAIN`.
- [ ] **Step 4: Run** Step 2's command, then `--testPathPatterns "mail-|inbox-"`. Expected: PASS, with the existing Yahoo preset cases unchanged.
- [ ] **Step 5: Docs and commit.** Run `pnpm check-types && pnpm lint`, then commit.

---

### Task 4: The description's text size set by its caller

**Files:**
- Modify: `apps/web/components/jobs/job-description.tsx:21` (drop `sm:prose-base` from the base classes)
- Modify: `apps/web/app/(dashboard)/jobs/[id]/page.tsx` (about line 455: pass `className="sm:prose-base"`)
- Modify: `apps/web/components/canvas/job-detail-panel.tsx` (about line 424: pass `className="max-w-none"`)
- Test: `tests/e2e/authed/job-detail-panel.authed.spec.ts`, `tests/e2e/authed/job-detail-id.authed.spec.ts`
- Docs: `.claude/rules/web-ui.md` (the panel line: "passing `max-w-none`; the job page passes `sm:prose-base`")

- [ ] **Step 1: Write the failing assertions** at the default desktop viewport:
  - In `job-detail-panel`, after the heading check: `await expect(dialog.locator(".prose")).toHaveCSS("font-size", "14px")`.
  - In `job-detail-id`, on a seeded job's page: `await expect(page.locator(".prose").first()).toHaveCSS("font-size", "16px")`.
- [ ] **Step 2: Run both specs.** Expected: both PASS today, because of the CSS order. Then prove they guard the change: temporarily delete `sm:prose-sm` from the panel's `className`. The panel assertion should then FAIL at 16px. Restore it.
- [ ] **Step 3: Implement** the three class edits.
- [ ] **Step 4: Run both specs.** Expected: PASS. Then `node -e` a `twMerge` of the panel's final class string, which should show no second `prose-*` size class.
- [ ] **Step 5: Docs and commit.**

---

### Task 5: The job detail panel fits a phone screen

**Files:**
- Modify: `apps/web/components/canvas/job-detail-panel.tsx`: `DialogContent` (about line 168), the action row (about line 247), the tab panel (about line 367), the title column
- Test: `tests/e2e/authed/job-detail-panel.authed.spec.ts`
- Docs: `.claude/rules/web-ui.md` (a new line for the panel on phones), a deviations row

- [ ] **Step 1: Write the failing E2E.** Add a describe at `375×667` and one at `320×568`, both with `hasTouch` and `isMobile`. Each seeds the job with a long title (about 90 characters), a long company name, a salary, two job types and a level in `beforeAll`, restores them in `afterAll`, and opens the panel through the existing stubbed search. It asserts:
  - the dialog's `scrollWidth <= clientWidth`;
  - the "Full page" link's and the salary badge's boxes sit inside the dialog's box;
  - after `dialog.evaluate(el => el.scrollTo(0, el.scrollHeight))`, the description's last list item is in view (`toBeInViewport()`).
- [ ] **Step 2: Run.** Expected: FAIL on `scrollWidth`, which measured 475 against 373 at 375.
- [ ] **Step 3: Implement** the measured classes:
  - `DialogContent`: `max-h-[90vh] max-w-2xl grid-cols-1 overflow-y-auto p-0 sm:overflow-hidden`.
  - Action row: add `flex-wrap`.
  - Tab panel: `px-6 py-4 sm:max-h-[50vh] sm:overflow-y-auto`.
  - Title column: `pointer-coarse:pr-12`, so the title clears the 44 px close button.
  - The tab change's `tabPanelRef.current?.scrollTo({ top: 0 })` (about line 95) does nothing below `sm`. Add a one-line comment saying so, and leave it.
- [ ] **Step 4: Run** this spec and `saved-evaluation`. Expected: PASS. Then measure at 1280×800: the dialog, the tab panel's 50vh scroller and the header look as before (record the box sizes in the commit).
- [ ] **Step 5: Docs and commit.**

---

### Task 6: Even breadcrumb gaps on touch, and no dead Companies link

**Files:**
- Modify: `apps/web/components/shared/breadcrumbs.tsx`
- Test: `apps/web/lib/__tests__/breadcrumbs.test.ts` (new; render with `react-dom/server`'s `renderToStaticMarkup`; mock `next/navigation` (`usePathname` returns the path), `lucide-react` (icons as `null`) and `next/link` (an `<a href>`, as `jobs-canvas-best-for-me.test.ts:8` does)
- Docs: `.claude/rules/web-ui.md` (the touch-target line: the gaps are 6 to 10.5 px)

- [ ] **Step 1: Write the failing test.** On `/companies/acme`, the markup has no `href="/companies"` and does have the text "Companies". On `/jobs/1`, it still has `href="/jobs"`.
- [ ] **Step 2: Run** `pnpm test --selectProjects web-lib --testPathPatterns breadcrumbs`. Expected: FAIL on the Companies link.
- [ ] **Step 3: Implement.**
  - Add `const NO_INDEX_PAGE = new Set(["companies"]);`. A non-last item whose segment is in that set renders as a plain `<span>`, not a `Link`.
  - Chevron (line 81, already `mx-1.5 h-3 w-3 pointer-coarse:mx-0.5`): add `shrink-0`.
  - Middle links and the plain span: add `pointer-coarse:px-1`.
  - The current-page span: add `pointer-coarse:ml-1`.
- [ ] **Step 4: Run** the test (PASS). Then measure at 375 px with touch, using a throwaway spec:
  - On `/jobs/<id>` the gaps are 6, 10.4, 10.5 and 6 px, and the chevrons are 12 px wide.
  - On `/companies/<slug>` every gap is 6 px.
  - At 1280 the gaps are unchanged.
- [ ] **Step 5: Docs and commit.**

---

### Task 7: The phone top bar shows the page's own heading

**Files:**
- Create: `apps/web/lib/stores/top-bar-store.ts`
- Modify: `apps/web/components/shared/page-header.tsx`, `apps/web/components/layout/sidebar.tsx` (the `MobileTopBar` title prop), `apps/web/lib/page-title.ts` (profile → "Profile")
- Test: `apps/web/lib/__tests__/page-title.test.ts`, `tests/e2e/authed/mobile-top-bar.authed.spec.ts`
- Docs: `.claude/rules/web-ui.md` (the `MobileTopBar` line), the deviations row

**Interfaces:**
- Produces `useTopBarTitleStore`, a zustand store `{ title: string | null; setTitle: (title: string | null) => void }`, initial `null`, in memory, beside `job-store.ts`.
- The dashboard `Sidebar` passes `title={barTitle ?? pageTitle(pathname)}`, where `barTitle` is `useTopBarTitleStore((s) => s.title)`. `AdminSidebar` is unchanged: admin pages don't render `PageHeader`.
- Admin pages are out of scope: they have inline `h1`s, and their bar reads "Admin · Users" over "User Management".

- [ ] **Step 1: Write the failing E2E** in `mobile-top-bar.authed.spec.ts` at 375×667:
  Every bar-title check is exact on the title span: `bar.locator(":scope > span")` with `toHaveText(...)`. "Contains Profile" already passes on "My Profile".
  - `/settings/api-docs`: the title span reads "API Documentation". There is exactly one `h1` (`page.locator("#main-content h1")`), and its box is at most 1 px tall.
  - `/profile`: the title span reads "Profile". This replaces line 49's `toContainText("My Profile")`. The drawer button on line 47 keeps its name "My Profile" (`sidebar.tsx:219`).
  - `/alerts`: the `h1`'s box is at most 1 px tall. The top of the scroll container (the `PageHeader` wrapper's next sibling) is within 1 px of the bar's bottom. The first card sits 16 px lower because of the container's `p-4`.
  - `/favorites`: favorite a seeded job through the API first, as `favorites.authed.spec.ts` does, and unfavorite it in `finally`. The title span reads "Saved Jobs · <n>", and the description line is visible.
  - Client navigation: open the drawer, go to Settings, and the title span reads "Settings". Open the drawer, go to Jobs, and it reads "Jobs". These are Review Focus 1 and 2.
  - A desktop case at 1280×800: on `/profile` the `h1` "Profile" is visible.

  Also update `page-title.test.ts`: `["/profile", "Profile"]`.
- [ ] **Step 2: Run** the spec and the unit test. Expected: FAIL on the new bar titles.
- [ ] **Step 3: Implement.**
  - **The store:** as in Interfaces.
  - **`PageHeader`:** in an effect, call `setTitle(count ? \`${title} · ${count.toLocaleString()}\` : title)`. Its cleanup sets `null`. (React runs the old page's cleanups before the new page's effects, so the order holds.)
  - **Hiding on phones:** the `h1` gets `max-md:sr-only`, and the icon and the count badge get `max-md:hidden`.
  - **The strip:** with no `description` and no `actions`, the outer wrapper gets `max-md:sr-only`, so the strip takes no space. Otherwise it stays, holding the description and actions.
  - **`pageTitle`:** profile → "Profile", so the first frame matches the heading. Update the comment on `page-title.ts:1`: the labels follow the page headings, not the nav. After mount the title changes on `/settings/api-docs` and organization pages, and Favorites, Applications and Organizations gain " · n" once their lists load.
- [ ] **Step 4: Run** the spec, `profile`, `settings`, `favorites` and `jobs-filters`. Expected: PASS. Measure `/profile`, `/settings` and `/organizations` at 375 px: record the space the strip freed in the commit.
- [ ] **Step 5: Docs and commit.**

---

### Task 8: The dashboard heading hidden on phones

**Files:**
- Modify: `apps/web/components/canvas/dashboard-canvas.tsx:146-149` (the icon and `h1` row)
- Test: `tests/e2e/authed/mobile-top-bar.authed.spec.ts`

- [ ] **Step 1: Write the failing assertion.** At 375×667, `/dashboard` before any search: the bar contains "Dashboard", there is exactly one `h1`, its box is at most 1 px tall, and the description line is visible.
- [ ] **Step 2: Run.** Expected: FAIL on the `h1` box.
- [ ] **Step 3: Implement:** add `max-md:sr-only` on the row `div` that holds the icon and the `h1`.
- [ ] **Step 4: Run** this spec and `dashboard`. Expected: PASS.
- [ ] **Step 5: Docs and commit.** Extend the Task 7 rule line: "/dashboard hides its heading row on phones".

---

### Task 9: Browser tab titles for seven client pages

**Files:**
- Create: `layout.tsx` in each of `apps/web/app/(dashboard)/{alerts,account,subscriptions,organizations,referral,developer}/` and in `settings/api-docs/`. Each exports `metadata` with `title` set to "Alerts", "Account", "Subscriptions", "Organizations", "Referral Program", "Developer API" or "API Documentation", and returns `children`, following `app/(dashboard)/settings/layout.tsx`. `/settings/api-docs` is a client page that today inherits "Settings", while Task 7's bar says "API Documentation".
- Test: `tests/e2e/authed/page-titles.authed.spec.ts` (new)

- [ ] **Step 1: Write the failing spec.** For each of the seven paths, `await expect(page).toHaveTitle(new RegExp(\`^${title} \\|\`))`, in one test inside `retryOnceAfterRateLimit`.
- [ ] **Step 2: Run.** Expected: FAIL, since each title is "Dashboard | …".
- [ ] **Step 3: Implement** the seven layouts.
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit.**

---

### Task 10: A lower overlay cap on short landscape screens

**Files:**
- Modify: `apps/web/app/(dashboard)/dashboard/page.tsx` (the overlay region, about line 270)
- Docs: `.claude/rules/web-ui.md` (the overlay line), the deviations row for the overlay cap

This is layout with no unit test. It has a measured pass mark instead.

- [ ] **Step 1: Measure before.** On `/dashboard` after a stubbed search, append a 2,000 px div to the overlay region. Expected: at 667×375 the job list shows about 38 px. At 375×667 the overlay is 267 and the list 173.
- [ ] **Step 2: Implement:** add `max-md:[@media(max-height:500px)]:max-h-[25dvh]` to the region's classes. It must be scoped to below `md`: unscoped, Tailwind emits it after `md:max-h-[60vh]`, so it would also win at 812×375 and in any short desktop window. Scoped, it compiles to nested `width < 48rem` and `max-height: 500px` queries.
- [ ] **Step 3: Measure after.** Pass marks:
  - at 667×375 the list shows at least 90 px;
  - at 375×667, 267 and 173 are unchanged;
  - at 1280×800 the overlay cap is still 480 px;
  - at 812×375 the overlay cap is still 60vh (225 px).
- [ ] **Step 4: Run** `chat-canvas-sync` and `mobile-top-bar`. Expected: PASS.
- [ ] **Step 5: Docs and commit.**

---

### Task 11: E2E for hybrid badges, the Profile editors and Best for me order

**Files:**
- Create: `tests/e2e/authed/work-mode.authed.spec.ts`
- Modify: `tests/e2e/authed/profile.authed.spec.ts`, `tests/e2e/authed/recommended.authed.spec.ts`

These cover code that exists, so each new test should pass at once. Prove each one guards its behaviour by breaking the code temporarily: the test must fail, then restore the code.

- [ ] **Step 1: Hybrid badge** (`work-mode.authed.spec.ts`).
  - Select a seeded job with `work_mode = 'hybrid'` and `external_id LIKE '%-seed-%'` whose title is unique among seeded jobs. Skip if there is none.
  - Test A, `/jobs/<id>`: `getByText("Hybrid", { exact: true })` is visible, and the details' work mode reads "Hybrid".
  - Test B, `/jobs`: search by the title, wait for the count line to change, and the card holding `View <title> details` contains "Hybrid" and not "Remote".
  - Temporary break: map hybrid to no badge in `workModeOf`.
- [ ] **Step 2: Profile editors** (`profile.authed.spec.ts`).
  - In "What matters most", Save is disabled. Change one factor's weight, and its share changes. Save, reload, and the weight is kept. Then "Reset to defaults", reload, and the default is back with Save disabled.
  - An invalid weight (`-1`) shows `role="alert"` on Save.
  - Always reset in `finally`, because every authed spec shares one user.
  - Temporary break: make Save send nothing.
- [ ] **Step 3: Best for me order on screen** (`recommended.authed.spec.ts`).
  - `request.get("/api/user/recommended-jobs?limit=25")` and take the first three titles.
  - On `/jobs`, click "Best for me" and wait for `aria-pressed="true"`.
  - The first three `View … details` buttons in the "Job listings" region name the same titles, in the same order.
  - Temporary break: reverse the list in the Jobs page's `showFirstPage`.
- [ ] **Step 4: Run** the three specs. Expected: PASS, after a FAIL under each temporary break.
- [ ] **Step 5: Commit.**

---

### Task 12: A local-only admin E2E user, and the admin specs

**Files:**
- Modify: `tests/e2e/auth.setup.ts`
- Create: `tests/e2e/helpers/local-db-guard.ts` and its test `tests/e2e/local-db-guard.spec.ts`, which runs with no server, like `rate-limit-helpers.spec.ts`
- Create: `tests/e2e/authed/admin.authed.spec.ts`
- Modify: `tests/e2e/admin.spec.ts` (its stale comment says non-admins go to `/chat`; they go to `/dashboard`)
- Modify: `apps/web/components/admin/analytics-dashboard.tsx:372` (the chart heading "Remote vs On-site" becomes "Work mode", since it shows four bars; no test or doc names the old text)
- Docs: `.claude/rules/e2e-tests.md` (admin specs use the admin user, whose rate-limit budget is its own, and stay read-only)

**Interfaces:**
- Produces `export const ADMIN_AUTH_FILE = "tests/e2e/.auth/admin.json"` from `auth.setup.ts`.
- Produces `assertLocalDatabase(url: string | undefined): void`. It throws unless the URL's hostname is `localhost` or `127.0.0.1`.

- [ ] **Step 1: Write the failing guard test.**
  - `assertLocalDatabase` passes for `postgres://u:p@localhost:5432/hust_test` and `postgres://u:p@127.0.0.1:55450/e2e_local`.
  - It throws for `postgres://u:p@db.example.com:5432/x`, `undefined` and `"not a url"`.
- [ ] **Step 2: Run** `mise x conda:postgresql@18.7 -- scripts/e2e-local.sh tests/e2e/local-db-guard.spec.ts`. Helper specs run in the normal `chromium` project, as `rate-limit-helpers.spec.ts` does. Expected: FAIL (the module is missing).
- [ ] **Step 3: Implement the guard and the admin setup.** A second `setup("authenticate admin", …)`:
  1. If `DATABASE_URL`'s host is not local, skip this setup with `setup.skip` and a console warning, never a throw: every `chromium` spec depends on the `setup` project, so a throw would lose them all. `admin.authed.spec.ts` skips itself when `ADMIN_AUTH_FILE` is missing. Then call `assertLocalDatabase(process.env.DATABASE_URL)` right before the role write, as the last line of defence.
  2. Sign up `e2e.admin@hust.test`.
  3. Set `emailVerified: true`, `onboardingCompleted: true` and `role: "admin"` through `db`.
  4. Sign in, and save the state to `ADMIN_AUTH_FILE`.

  Never seed the admin in `packages/db/src/seed.ts`, which is also the dev seed.
- [ ] **Step 4: Write `admin.authed.spec.ts`.** It is read-only: it never clicks Save, a role control or a delete. Wrap each test in `retryOnceAfterRateLimit`. Use the admin state unless a case says otherwise.
  - **API:** `GET /api/admin/analytics/job-stats` returns 200, and its `remoteBreakdown[].type` set equals `{Remote, Hybrid, On-site, Not stated}`, each with a count above 0.
  - **Page (1366×768):** on `/admin/analytics` the "Work mode" heading is visible.
  - **Phones (375×667, touch):** one test per page for `/admin`, `/admin/users`, `/admin/jobs`, `/admin/analytics`, `/admin/branding` and `/admin/ai-config`. The header holding "Open admin navigation menu" is visible and shows `pageTitle(path)`. Its bottom is at or above `#main-content`'s top. The menu button is at least 44×44. `document.documentElement.scrollWidth <= innerWidth`.
  - **The menu, on `/admin/users`:** opening it focuses "Close admin navigation menu", and Escape returns focus to the menu button.
  - **Non-admin** (`tests/e2e/.auth/user.json`): the same GET returns 403, and `/admin` redirects to `/dashboard`.
- [ ] **Step 5: Run** the guard spec, then `admin.authed.spec.ts`, then the whole `tests/e2e/authed/` folder once. Expected: PASS. Better Auth's own rate limit isn't configured in `packages/auth`, so it runs on its defaults, which may apply only to a production build. The local run uses `next dev`, so CI's production build is the real check that a second sign-in stays under the limit: read the push run's E2E job before the release.
- [ ] **Step 6: Docs and commit.**

---

### Task 13: Release (the owner's call)

- [ ] Whole-change review: one fresh reviewer (Opus, high) on this plan's commits. Fix Critical and Important findings with a failing test first. Record Minors.
- [ ] Local checks: `pnpm lint && pnpm check-types && pnpm test`, then every spec this plan touched.
- [ ] Pushing, tagging, the release run, the deploy request (the owner's go) and the release news each wait for the owner. This can ship in one release with the held v0.3.29 work.
- [ ] Live checks at 375 px with touch:
  - the panel fits;
  - the bar shows "API Documentation" on `/settings/api-docs`;
  - the tab title on `/alerts`.

  Then set **Status** to "Finished" and move this plan to `plans/completed/`.

## Not in this plan

| Item | Why |
|---|---|
| Landscape at 812×375 and wider | The limit is the canvas width beside the chat and sidebar. Starting them collapsed on short screens is a design call |
| Admin pages' title in the bar | Their bar adds context ("Admin · Users") over a different heading ("User Management"). It isn't a repeat |
| `ymail.com` and `rocketmail.com` presets | Not reported by users, and no help row either |
| Generics named like an HTML tag | Matching ignores case, so `List<B> Foo<P> Bar<A> Baz<I> Opt<S> List<Code>` become `List Foo Bar Baz Opt List`. Rare in job ads. This is the cost of the tag-name list |
| An excerpt whose link never closes | It is still dropped, and the excerpt can fall under 300 characters (284 in Task 2's guard case), as today |
| Several long URLs early in a description | Several URLs of about 500 characters in the first 2,000 characters can still leave a chat excerpt under 300 characters, the scan's bound. Rare input |
| Non-local E2E databases | The admin setup skips there. Nobody runs E2E against one today |
| Live checks on production data volumes and iOS Safari toolbars | Need the owner's phone and account. Task 13 lists them |

## Review record

One review (Fable, medium, 2026-12-10) against the code. Each claim was checked before it was applied: the excerpt cases and the linked-image fix were run with tsx, and the file and line references were read.
- **Task 2:** the far-closing case starts at 280, not 294. The linked image needs the sticky `](…)` tail. The unclosed-link case is a guard, and its short excerpt is a known limit.
- **Task 7:** bar-title checks are exact on the title span. The `/alerts` check targets the scroll container's top, not the first card. `/favorites` favorites a job first. More pages than two change title after mount.
- **Task 10:** the short-height cap is scoped with `max-md:`, so 812×375 and short desktop windows keep 60vh.
- **Task 12:** the chart heading's file is `components/admin/analytics-dashboard.tsx`. The admin setup skips instead of throwing on a non-local database. CI is the real check of the second sign-in.
- **Task 1:** more tag names in both lists, and Step 2 says which tests fail.
- **Task 9:** gains `/settings/api-docs`.
- **Smaller fixes:** line references (Tasks 1, 3 and 8), Task 6's mocks and its existing chevron classes.

## Execution record

Run subagent-driven on 2026-12-10: one implementer and one reviewer per task.

- **Commits:**
  - `b3fa977` (Task 1) fix(web): keep generics in job card previews, and space more block tags
  - `8b520a5` (Task 2) fix(ai): finish or unwrap links in searchJobs excerpts, escapes included
  - `f906cef` (Task 3) fix(web): show the Yahoo help link only for Yahoo Mail domains
  - `ca8632f` (Task 4) fix(web): set the job description's text size by caller, not CSS order
  - `2e66253` (Task 5) fix(web): keep the job detail panel inside the screen on phones
  - `c22a2c0` (Task 6) fix(web): even breadcrumb gaps on touch screens, and no link to a missing Companies page
  - `907725b` (Task 7) feat(web): the phone top bar shows the page's own heading
  - `c9b4a36` (Task 8) fix(web): hide the dashboard heading on phones under the bar title
  - `a01ed52` (Task 9) fix(web): give seven dashboard pages their own browser tab title
  - `73f97b4` (Task 10) fix(web): lower the dashboard overlay cap on short landscape screens
  - `6175f16` (Task 11) test(e2e): cover hybrid badges, the Profile editors and Best for me order on screen
  - `49f815b` (Task 12) test(e2e): a local-only admin user, and specs for the admin pages and job-stats chart
  - `ad519b1` (A) fix(admin): the user growth and AI usage charts load again
  - `4fec01c` (B) fix(web): stop the dashboard's favorites update loop
  - `93c0b3c` (C) fix(web): keep the chat's Send button on screen on phones
- **Owner-added fixes:** A fixed the admin analytics 500s, B the dashboard's favorites update loop, C the phone Send button.
- **Fix rounds:**
  - Task 7 moved to `useLayoutEffect`. The failing case did not reproduce on the dev server.
  - Task 11 fixed the badge locator and reset the shared user's state.
- **Whole-change review:** 0 Critical, 0 Important, 9 Minor. Ready to release after the commit that settles its notes.
- Local checks on `16dcf89`: lint and types clean, Jest 5,255 passed, whole local E2E 247 passed and 2 skipped.
- **Left for later:**
  - A failing admin setup fails every chromium spec. Split it into its own project if that bites, and watch the first push run.
  - The panel specs share seeded job [0]. That is safe only at one worker.
  - `NO_FAVORITES` is a mutable Set.
  - The chat slide-over spec never overfills the message list.
  - The Best for me test compares titles.
  - The ai-usage E2E doesn't check a row's shape on an empty table.
  - CI has no type check for `tests/e2e`, so a bad import sat there unnoticed.
  - The job detail panel clips at 667×375 landscape (it did before this plan).
  - Job card previews leave an `<svg>`'s children as text.
