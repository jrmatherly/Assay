import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { classifyInboxEmail, type InboxClassifyResult } from "./classify-email";

/**
 * Opt-in regression check of the real classifier against the prototype's labelled datasets,
 * scored with the rules of the prototype's metrics.mts. It calls the model, so it needs a key:
 *
 *   INBOX_EVAL_DIR=<dir with corpus.json and heldout.json> pnpm test --selectProjects ai --testPathPatterns classify-email.eval
 *
 * Skipped when INBOX_EVAL_DIR is unset.
 */

interface EvalEmail {
  id: string;
  /** "pipeline" marks job mail. Not related to InboxClassifyResult.kind. */
  kind: string;
  label: string;
  from: string | null;
  subject: string | null;
  body: string;
}

interface Bar {
  minMoves: number;
  minJob: number;
  maxLeak: number;
}

// Wrong high-confidence suggestions and unlabelled results must be 0 on both sets.
const SETS: [file: string, bar: Bar][] = [
  // 30, not 31: the untrusted wrapper costs one high-confidence move on this set (measured 2026-12-11).
  ["corpus.json", { minMoves: 30, minJob: 55, maxLeak: 4 }],
  ["heldout.json", { minMoves: 17, minJob: 26, maxLeak: 3 }],
];

const CONCURRENCY = 6;
const stage = (c: string) => (c === "scheduling" ? "interview" : c);
const isMove = (c: string) => ["offer", "rejection", "interview"].includes(stage(c));

async function classifyAll(emails: EvalEmail[]): Promise<InboxClassifyResult[]> {
  const results: InboxClassifyResult[] = new Array(emails.length);
  let next = 0;
  const worker = async () => {
    while (next < emails.length) {
      const i = next++;
      const { from, subject, body } = emails[i]!;
      results[i] = await classifyInboxEmail({ from, subject, body });
    }
  };
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  return results;
}

function score(emails: EvalEmail[], results: InboxClassifyResult[]) {
  const rows = emails.map((e, i) => {
    const r = results[i]!;
    return { e, r, c: r.kind === "labelled" ? r.classification : null };
  });
  const suggested = rows.filter(({ c }) => c && isMove(c.category) && c.confidence === "high");
  const wrong = suggested.filter(({ e, c }) => stage(c!.category) !== stage(e.label));
  const job = rows.filter(({ e }) => e.kind === "pipeline");
  const non = rows.filter(({ e }) => e.kind !== "pipeline");
  const labelledJob = ({ c }: (typeof rows)[number]) => c !== null && c.category !== "other";
  return {
    wrong: wrong.map(({ e, c }) => `${e.id}:${e.label}->${c!.category}`),
    moves: suggested.length - wrong.length,
    truthMoves: rows.filter(({ e }) => isMove(e.label)).length,
    job: job.filter(labelledJob).length,
    jobTotal: job.length,
    leak: non.filter(labelledJob).length,
    nonTotal: non.length,
    unlabelled: rows.filter(({ c }) => !c).map(({ e, r }) => `${e.id}:${r.kind}`),
  };
}

const dir = process.env.INBOX_EVAL_DIR;
const suite = dir ? describe : describe.skip;

suite("classifyInboxEmail regression (real model)", () => {
  it.each(SETS)(
    "%s meets the pass bar",
    async (file, bar) => {
      const emails: EvalEmail[] = JSON.parse(readFileSync(resolve(dir!, file), "utf8")).emails;
      const s = score(emails, await classifyAll(emails));
      console.log(
        `${file}: wrong high-confidence suggestions ${s.wrong.length} [${s.wrong.join(" ")}] | ` +
          `real moves suggested ${s.moves}/${s.truthMoves} | job mail labelled ${s.job}/${s.jobTotal} | ` +
          `non-job labelled ${s.leak}/${s.nonTotal} | not labelled ${s.unlabelled.length} [${s.unlabelled.join(" ")}]`,
      );
      expect(s.wrong).toEqual([]);
      expect(s.moves).toBeGreaterThanOrEqual(bar.minMoves);
      expect(s.job).toBeGreaterThanOrEqual(bar.minJob);
      expect(s.leak).toBeLessThanOrEqual(bar.maxLeak);
      expect(s.unlabelled).toEqual([]);
    },
    600_000,
  );
});
