import { tool } from "ai";
import { z } from "zod";
import { db, emailMessages } from "@ever-hust/db";
import { and, desc, eq, sql } from "drizzle-orm";
import { untrusted } from "../policy/untrusted";

/**
 * Read-only inbox tools so the orchestrator can triage the user's connected
 * mailbox ("what interview invites do I have?", "summarize the recruiter
 * emails", "what did Acme say?"). Sending is a user/UI action (or the
 * "Draft with AI" flow) — these tools never send.
 */

export const getInboxThreadsTool = tool({
  description:
    "List the user's recent email conversations from their connected inbox (subject, latest sender, snippet, message count). Use to summarize the inbox or find a specific thread before reading it with getInboxThread.",
  inputSchema: z.object({
    userId: z.string().optional(), // injected server-side
    limit: z.number().int().min(1).max(50).optional(),
  }),
  execute: async ({ userId, limit = 20 }) => {
    if (!userId) return { connected: false, threads: [] };
    try {
      const rows = await db
        .select({
          id: emailMessages.id,
          threadKey: emailMessages.threadKey,
          subject: emailMessages.subject,
          fromAddr: emailMessages.fromAddr,
          snippet: emailMessages.snippet,
          direction: emailMessages.direction,
          sentAt: emailMessages.sentAt,
        })
        .from(emailMessages)
        .where(eq(emailMessages.userId, userId))
        .orderBy(desc(emailMessages.sentAt), desc(emailMessages.createdAt))
        .limit(200);

      if (rows.length === 0) return { connected: false, threads: [] };

      const byThread = new Map<string, { threadKey: string; subject: string | null; lastFrom: string | null; snippet: string | null; count: number }>();
      for (const r of rows) {
        const key = r.threadKey || `msg-${r.id}`;
        const t = byThread.get(key);
        if (t) {
          t.count++;
        } else {
          // Rows run newest first. The key the model gets names the newest message, never the
          // stored key: an old row's is its subject, which getInboxThread reads as a lookup.
          byThread.set(key, {
            threadKey: `msg-${r.id}`,
            subject: untrusted(r.subject?.slice(0, 300), "email"),
            lastFrom: r.direction === "inbound" ? untrusted(r.fromAddr?.slice(0, 320), "email") : null,
            snippet: untrusted(r.snippet, "email"),
            count: 1,
          });
        }
      }
      return { connected: true, threads: Array.from(byThread.values()).slice(0, limit) };
    } catch (err) {
      console.error("[inbox-tools] getInboxThreads failed:", err instanceof Error ? err.message : err);
      return { connected: false, threads: [], error: "Could not read the inbox." };
    }
  },
});

export const getInboxThreadTool = tool({
  description:
    "Read one email conversation (by a threadKey from getInboxThreads, or msg-<id> naming one of its messages) so you can summarize it or help draft a reply. Returns its newest 20 messages, oldest first: sender, direction, date, and body.",
  inputSchema: z.object({
    userId: z.string().optional(), // injected server-side
    threadKey: z.string().max(300).describe("A threadKey from getInboxThreads, or msg-<id>"),
  }),
  execute: async ({ userId, threadKey }) => {
    if (!userId) return { found: false };
    // `msg-<id>` names a message: the inbox's key for a subjectless one, and Draft with AI's
    // key for any thread, since a thread key is the sender's subject.
    const msgId = /^msg-(\d+)$/.exec(threadKey);
    try {
      let byThread = msgId ? null : threadKey;
      if (msgId) {
        const [named] = await db
          .select({ threadKey: emailMessages.threadKey })
          .from(emailMessages)
          .where(and(eq(emailMessages.userId, userId), eq(emailMessages.id, Number(msgId[1]))))
          .limit(1);
        if (!named) return { found: false, message: "No conversation matched that thread." };
        byThread = named.threadKey || null;
      }
      const rows = await db
        .select({
          direction: emailMessages.direction,
          fromAddr: emailMessages.fromAddr,
          toAddrs: emailMessages.toAddrs,
          subject: emailMessages.subject,
          bodyText: emailMessages.bodyText,
          snippet: emailMessages.snippet,
          sentAt: emailMessages.sentAt,
        })
        .from(emailMessages)
        .where(
          and(
            eq(emailMessages.userId, userId),
            byThread ? eq(emailMessages.threadKey, byThread) : eq(emailMessages.id, Number(msgId![1])),
          ),
        )
        // The newest messages, the ones a reply answers, read oldest first.
        .orderBy(sql`${emailMessages.sentAt} desc nulls last`, desc(emailMessages.createdAt))
        .limit(20);

      if (rows.length === 0) return { found: false, message: "No conversation matched that thread." };
      return {
        found: true,
        messages: rows.reverse().map((r) => ({
          direction: r.direction,
          from: untrusted(r.fromAddr?.slice(0, 320), "email"),
          to: untrusted(r.toAddrs?.slice(0, 320), "email"),
          subject: untrusted(r.subject?.slice(0, 300), "email"),
          body: untrusted((r.bodyText ?? r.snippet)?.slice(0, 4000), "email"),
          sentAt: r.sentAt,
        })),
      };
    } catch (err) {
      console.error("[inbox-tools] getInboxThread failed:", err instanceof Error ? err.message : err);
      return { found: false, error: "Could not read the conversation." };
    }
  },
});
