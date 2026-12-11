import { db, emailMessages } from "@ever-hust/db";
import { and, asc, eq, gt, isNull } from "drizzle-orm";
import { classifyInboxEmail } from "@ever-hust/ai";
import { passesJobGate } from "./inbox-gate";
import { loadJobCandidates, type JobMatch } from "./inbox-sync";
import { STORED_BODY_MAX_CHARS } from "./inbox-limits";

const BATCH = 200;

export interface InboxPruneResult {
  mode: string;
  scanned: number;
  deleted: number;
  relabelled: number;
  keptUnlabelled: number;
  /** Rows skipped on a caught error (a failed read or write); the walk moved past them. */
  errored: number;
  cursor: number;
  done: boolean;
}

/**
 * One-off: applies the job-mail rules to inbound mail stored before them. Walks inbound rows with
 * no `category_confidence` by id after `cursor`: a row that fails the sender check or is labelled
 * `other` is deleted, a job label is written, and a row with no model configured stays unlabelled.
 * Rows the new sync labelled have a confidence and are never judged again. `dry-run` makes the same
 * model calls and writes nothing. Stops at `deadline` (epoch ms) or before a row whose model call
 * failed, with `done: false` and the cursor to send next.
 */
export async function runInboxPrune(opts: {
  mode: "dry-run" | "delete";
  cursor?: number;
  deadline: number;
}): Promise<InboxPruneResult> {
  const write = opts.mode === "delete";
  const res: InboxPruneResult = { mode: opts.mode, scanned: 0, deleted: 0, relabelled: 0, keptUnlabelled: 0, errored: 0, cursor: opts.cursor ?? 0, done: false };
  const companiesOf = new Map<string, JobMatch[]>();

  for (;;) {
    if (Date.now() >= opts.deadline) return res;
    const rows = await db
      .select({
        id: emailMessages.id,
        userId: emailMessages.userId,
        fromAddr: emailMessages.fromAddr,
        replyTo: emailMessages.replyTo,
        subject: emailMessages.subject,
        snippet: emailMessages.snippet,
        bodyText: emailMessages.bodyText,
      })
      .from(emailMessages)
      .where(and(eq(emailMessages.direction, "inbound"), isNull(emailMessages.categoryConfidence), gt(emailMessages.id, res.cursor)))
      .orderBy(asc(emailMessages.id))
      .limit(BATCH);
    if (rows.length === 0) return { ...res, done: true };

    for (const row of rows) {
      if (Date.now() >= opts.deadline) return res;
      try {
        let companies = companiesOf.get(row.userId);
        if (!companies) companiesOf.set(row.userId, (companies = await loadJobCandidates(row.userId)));
        const byId = eq(emailMessages.id, row.id);
        const bodyText = row.bodyText?.slice(0, STORED_BODY_MAX_CHARS) ?? null;

        if (!passesJobGate(row, companies)) {
          if (write) await db.delete(emailMessages).where(byId);
          res.deleted++;
        } else {
          const result = await classifyInboxEmail({ from: row.fromAddr, subject: row.subject, body: row.bodyText ?? row.snippet ?? "" });
          if (result.kind === "failed" && result.reason === "error") return res;
          if (result.kind === "failed") {
            // Left as it is: still unlabelled, so a later run tries it again.
            res.keptUnlabelled++;
          } else if (result.kind === "labelled" && result.classification.category === "other") {
            if (write) await db.delete(emailMessages).where(byId);
            res.deleted++;
          } else if (result.kind === "labelled") {
            const { category, confidence } = result.classification;
            if (write) await db.update(emailMessages).set({ category, categoryConfidence: confidence, bodyHtml: null, bodyText }).where(byId);
            res.relabelled++;
          } else {
            // No model: kept unlabelled (decision 6).
            if (write) await db.update(emailMessages).set({ category: null, bodyHtml: null, bodyText }).where(byId);
            res.keptUnlabelled++;
          }
        }
      } catch (err) {
        // Never the message: a Drizzle error's holds the row's values.
        res.errored++;
        const e = err as { cause?: { code?: unknown }; name?: unknown } | null;
        console.warn(`[inbox-prune] row ${row.id}: ${String(e?.cause?.code ?? e?.name ?? "unknown")}`);
      }
      res.scanned++;
      res.cursor = row.id;
    }
  }
}
