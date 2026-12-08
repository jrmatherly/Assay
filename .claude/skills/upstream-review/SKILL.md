---
name: upstream-review
description: Review what changed in the upstream project this fork came from since the last review, decide per commit whether the fork adopts, adapts or skips it, and port the wanted ones without disturbing our deviations. Use for "sync from upstream", "what changed upstream", "review upstream", "are we behind upstream", "bring upstream commit X in", or any periodic upstream check. Encodes the port-first rule, the watermark, the per-file divergence markers, the patch check, the decision log and the deviations table.
argument-hint: "[--stat | --urls | --tip | --show <sha> | --port <sha> | --port-check <sha> | --diverged | --dry-run-merge | --github | --advance <sha>]"
---

# Upstream review

This repo is a fork of `ever-co/hust` (named `ever-co/ever-hust` until 2026-12-06) and shares history with it. The upstream URL, the fork point and the last reviewed commit are in `docs/upstream-review/watermark.json`. Divergence is intended: the goal of a review is to know what upstream did and take what fits, never to reach parity.

## Sync policy: port, never merge

Upstream lands about 90 commits a month. A merge would bring all of them in unreviewed, including changes that undo a deviation. So:

- **Each wanted upstream commit is ported on its own.** One upstream change is one commit here. Its message ends with `Ported from upstream <full sha>`.
- **ADOPT is a cherry-pick.** `git cherry-pick -x <sha>` when `--port-check` passes for every file, then amend the message to add the `Ported from upstream` line.
- **ADAPT is a partial apply plus hand work.** Apply the files that pass with `$S --port <sha> | git apply -v --include=<path>`, and port the failing files by hand. `git apply --include` exits 0 when the path matches nothing, so read the `-v` output or `git status` to confirm a file changed.
- **A skipped commit needs no code.** It gets a verdict row, and a row in the deviations table when the skip is a standing rule.
- **The fork never records upstream ancestry**, so a GitHub compare will always read "behind". The watermark and the decision logs are the record of what was reviewed.

## Tooling

| Piece | Path |
| --- | --- |
| Driver | `${CLAUDE_SKILL_DIR}/scripts/upstream-review.sh` (needs `jq`; `--github` needs `gh` and an `origin` remote) |
| Watermark (tracked) | `docs/upstream-review/watermark.json` |
| Decision logs (tracked) | `docs/upstream-review/reviews/<YYYY-MM-DD>-review.md` |
| Deviations table (tracked) | `docs/upstream-review/deviations.md` |

```bash
S=.claude/skills/upstream-review/scripts/upstream-review.sh
$S                    # fetch, list un-reviewed commits oldest first, window end, merge-base
$S --stat             # + each touched file with a divergence marker
$S --urls             # + github commit URL per commit (for the log)
$S --show <sha>       # one commit's diff as upstream wrote it
$S --port <sha>       # the same diff as a plain patch for git apply
$S --port-check <sha> # which files of that patch apply to HEAD; exit 1 if any fails
$S --diverged         # our footprint against the merge-base
$S --dry-run-merge    # how many files a merge would conflict in (a size check only)
$S --github           # GitHub compare for the current branch
$S --advance <end>    # after the log names <end>; refuses to move backward or without a log
```

`UPSTREAM_REVIEW_OFFLINE=1` skips the fetch and uses the cached upstream refs. The listing's `upstream refs:` line says `CACHED` when the refs were not fetched in that run. Do not conclude "nothing new" from a cached listing.

Upstream has no release tags today, so the window always ends at the branch tip. If upstream starts tagging `v*`, the driver ends the window at the newest tag past the watermark (`--tip` forces the tip) and keeps those tags under `refs/upstream-review/upstream/tags/`, never `refs/tags/`.

The driver sets `remote.upstream.tagOpt --no-tags`, `remote.upstream.pruneTags false` and a dead `remote.upstream.pushurl` on every run, so a push can never reach upstream. This clone has `fetch.prune` set, and without those two settings a plain `git fetch upstream` could mirror upstream's tags over ours.

Tags on a listed commit: `[merge]` (classify its parents, not the merge) and `[release vX]`. Markers in `--stat` compare the fork's copy at `HEAD` with the commit's parent:

| | Meaning | For a port |
| --- | --- | --- |
| `=` | ours equals the pre-image | applies as written |
| `<` | ours equals the fork point, not the pre-image | an upstream commit after the fork point touched it first; find that commit's verdict in the decision logs before porting this one |
| `~` | ours differs from both | we changed it; `--port-check` tells whether the patch still applies |
| `x` | we removed it (it existed at the fork point) | check the deviations table; usually SKIP for that file |
| `^` | never here: upstream added it after the fork point | the commit that added it was not ported; port that one first, or SKIP |
| `+` | new upstream file | the port creates it |
| `bin` | binary | inspect by hand |

## Method

1. Run `$S --stat`. Group the non-merge commits by area (API routes, AI chat and tools, database schema and migrations, auth, jobs sync and triggers, UI and components, payments, E2E and unit tests, CI and deploy, docs and specs).
2. Read `docs/upstream-review/deviations.md`. A commit that contradicts a recorded deviation is SKIP without further debate.
3. For each non-merge commit, `--show <sha>` and read the diff against its parent. For a window over about 15 commits, dispatch one reviewer subagent per area with the SHAs, the marker output and this file, and synthesize one log. Re-check the top claims yourself before ranking them.
4. Classify our state from the markers and the diff: ALREADY-HAVE (we fixed it another way), ABSENT, DIVERGED, PARTIAL.
5. Verdict:
   - `ADOPT`: port as upstream wrote it.
   - `ADAPT`: port the logic, keep ours where the deviations table says so.
   - `SKIP`: not wanted. Give the reason.
   - `MONITOR`: an upstream feature that overlaps one of ours or one we may want later. Record what it does better.
6. Run `--port-check <sha>` for every ADOPT and ADAPT and put the result in the log. It sizes the port.
7. Write every verdict with file-level evidence and the commit URL to the dated decision log (template below). Rank the ADOPT and ADAPT rows by value to this fork.
8. `$S --advance <end>` and commit `docs/upstream-review/`. `--advance` needs the log's `Window:` line to end with the full END SHA, as the template has it.
9. The owner picks which rows to port. Record each port's commit in the log's "Landed" section.

### Validating a port

```bash
pnpm lint
pnpm check-types
pnpm test --testPathPatterns <file>        # or pnpm test for everything
pnpm test:e2e                             # when a page, a route or a spec under tests/e2e changed
```

A port brings upstream's test with it when upstream wrote one. A patch can pass `git apply` and still be wrong, so the tests decide.

### Schema changes

A commit that changes `packages/db/src/schema/` or adds a file under `packages/db/drizzle/` changes the database. Port it alone, never batched with another change, and run `pnpm db:push` against a local database before calling it done. Upstream also keeps `packages/db/scripts/ensure-*.cjs` for its production database; those are upstream's deploy path, so port the schema change and decide separately whether the script is needed here.

## Rules for this repo

- **An upstream file under `.claude/`, `AGENTS.md` or `CLAUDE.md` is ADAPT at most.** Ours were restructured into `.claude/rules/` (see the deviations table). Upstream appends a paragraph to `CLAUDE.md` with most fixes (33 of the 40 commits before the fork point): read it, and put the invariant and the test that guards it into the matching rule file.
- **`apps/web/lib/__tests__/repo-docs.test.ts` and `toolchain-versions.test.ts` read the instruction files and the toolchain pins.** A port that touches Node, pnpm, `next` or the Dockerfiles must leave both green.
- **`pnpm-lock.yaml` is regenerated, never ported.** Take the `package.json` change and run `pnpm install`.
- **A dependency bump is its own decision.** Do not take one as a side effect of another port.
- **Check a fix against what we already did.** ALREADY-HAVE is a valid state, and the better of the two fixes wins.
- **A watermark advance without a decision log is a lost review.** `--advance` refuses when no log names the SHA.

## Decision log template

```markdown
# Upstream review - <YYYY-MM-DD>

Window: `<from>..<full end sha>` (tip), N commits (M merges). Driver: `--stat`, `--dry-run-merge` (K conflicting files).

## Headline
One paragraph: what the window is about, what is worth taking, anything that needs the owner's decision.

## Verdicts
| # | Commit | Area | Our state | Markers | Port check | Verdict | Evidence |
|---|--------|------|-----------|---------|------------|---------|----------|
| 1 | <short> | API routes | ABSENT | `= +` | 4 apply, 1 fail | ADOPT | what it changes, where, why it fits; <commit url> |

## Recommended ports, in order
Each with the reason and the expected size.

## Landed
Commit SHAs as ports land.

## Red flags
Anything upstream did that this fork must watch (a changed security boundary, a renamed path, a new dependency).
```
