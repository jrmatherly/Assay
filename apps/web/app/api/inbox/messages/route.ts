import { applications, db, emailMessages, jobs } from "@ever-hust/db";
import { and, desc, eq, inArray, isNotNull, ne } from "drizzle-orm";
import type { NextResponse } from "next/server";
import { requireNonGuestUser } from "../../../../lib/get-session-user";
import { applyRateLimit } from "../../../../lib/rate-limit";
import { apiSuccess, apiError } from "../../../../lib/api-response";

// body_html is left out: inbound rows never have it and the list does not show it. received_at
// is left out: only the retention cleanup reads it.
const listColumns = {
  id: emailMessages.id,
  userId: emailMessages.userId,
  accountId: emailMessages.accountId,
  uid: emailMessages.uid,
  messageId: emailMessages.messageId,
  threadKey: emailMessages.threadKey,
  direction: emailMessages.direction,
  category: emailMessages.category,
  categoryConfidence: emailMessages.categoryConfidence,
  jobId: emailMessages.jobId,
  fromAddr: emailMessages.fromAddr,
  toAddrs: emailMessages.toAddrs,
  replyTo: emailMessages.replyTo,
  inReplyTo: emailMessages.inReplyTo,
  referencesHeader: emailMessages.referencesHeader,
  subject: emailMessages.subject,
  snippet: emailMessages.snippet,
  bodyText: emailMessages.bodyText,
  sentAt: emailMessages.sentAt,
  seen: emailMessages.seen,
  createdAt: emailMessages.createdAt,
};

type Row = Omit<typeof emailMessages.$inferSelect, "bodyHtml" | "receivedAt">;

interface ThreadView {
  threadKey: string;
  subject: string | null;
  lastAt: string | null;
  count: number;
  messages: Row[];
}

/** GET — the user's messages grouped into conversations (newest thread first). */
export async function GET() {
  let user;
  try {
    user = await requireNonGuestUser();
  } catch (response) {
    return response as NextResponse;
  }
  const rl = applyRateLimit(user.id, "authenticated");
  if (rl) return rl;

  try {
    const rows = await db
      .select(listColumns)
      .from(emailMessages)
      .where(eq(emailMessages.userId, user.id))
      .orderBy(desc(emailMessages.sentAt), desc(emailMessages.createdAt))
      .limit(300);

    const byThread = new Map<string, ThreadView>();
    for (const r of rows) {
      const key = r.threadKey || `msg-${r.id}`;
      let t = byThread.get(key);
      if (!t) {
        t = { threadKey: key, subject: r.subject, lastAt: null, count: 0, messages: [] };
        byThread.set(key, t);
      }
      t.messages.push(r);
      t.count++;
    }

    const threads = Array.from(byThread.values()).map((t) => {
      // messages came newest-first; keep oldest-first within a thread for reading.
      t.messages.sort(
        (a, b) =>
          (a.sentAt?.getTime() ?? a.createdAt.getTime()) -
          (b.sentAt?.getTime() ?? b.createdAt.getTime()),
      );
      const last = t.messages[t.messages.length - 1]!;
      t.subject = t.messages[0]?.subject ?? t.subject;
      t.lastAt = (last.sentAt ?? last.createdAt).toISOString();
      return t;
    });
    threads.sort((a, b) => (b.lastAt ?? "").localeCompare(a.lastAt ?? ""));

    const jobIds = [...new Set(rows.flatMap((r) => (r.jobId == null ? [] : [r.jobId])))];
    const messageIds = rows.map((r) => r.id);
    const [linkedJobs, suggestions] = await Promise.all([
      jobIds.length === 0
        ? []
        : db
            .select({ id: jobs.id, title: jobs.title, companyName: jobs.companyName })
            .from(jobs)
            .where(inArray(jobs.id, jobIds)),
      messageIds.length === 0
        ? []
        : db
            .select({
              applicationId: applications.id,
              jobId: applications.jobId,
              stage: applications.suggestedStage,
              emailMessageId: applications.suggestedEmailId,
            })
            .from(applications)
            .where(
              and(
                eq(applications.userId, user.id),
                isNotNull(applications.suggestedStage),
                inArray(applications.suggestedEmailId, messageIds),
                ne(applications.status, "failed"),
              ),
            ),
    ]);

    return apiSuccess({ threads, jobs: linkedJobs, suggestions });
  } catch (err) {
    console.error("[api/inbox/messages] failed:", err instanceof Error ? err.message : err);
    return apiError("Failed to load messages");
  }
}
