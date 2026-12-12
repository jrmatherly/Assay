import { createHash } from "node:crypto";
import { db, emailMessages } from "@ever-hust/db";
import { and, asc, eq, inArray, isNotNull, ne } from "drizzle-orm";

export type ThreadHeaders = { messageId: string | null; inReplyTo: string | null; references: string[] };

/** A Message-ID in the form `email_messages.message_id` stores it: angle brackets kept, NULs removed (Postgres refuses them), trimmed. */
export function normId(id: string): string {
  return id.replaceAll("\u0000", "").trim();
}

/** RFC 5322's line limit: a longer id cannot have been stored from a real header. */
const MAX_ID_CHARS = 998;
/** The References tail to look up. The root and the newest parents find a stored thread; the full list can pass Postgres's bind limit. */
const REFERENCES_TAIL = 20;

/** A key from the conversation's root id, never its subject, so two companies' "Your application" threads stay apart. */
export function threadKeyOf(m: ThreadHeaders): string | null {
  const root = m.references[0] ?? m.inReplyTo ?? m.messageId;
  if (!root) return null;
  return `t-${createHash("sha256").update(normId(root)).digest("hex").slice(0, 32)}`;
}

/** The oldest stored parent's key (a subject key from before this change included), else threadKeyOf. */
export async function resolveThreadKey(accountId: number, m: ThreadHeaders): Promise<string | null> {
  const candidates = [m.references[0], ...m.references.slice(-REFERENCES_TAIL), m.inReplyTo];
  const parents = [...new Set(candidates.filter((id): id is string => !!id).map(normId))].filter(
    (id) => id.length > 0 && id.length <= MAX_ID_CHARS,
  );
  if (parents.length > 0) {
    const rows = await db
      .select({ threadKey: emailMessages.threadKey })
      .from(emailMessages)
      .where(and(eq(emailMessages.accountId, accountId), inArray(emailMessages.messageId, parents), isNotNull(emailMessages.threadKey), ne(emailMessages.threadKey, "")))
      .orderBy(asc(emailMessages.id))
      .limit(1);
    if (rows[0]?.threadKey) return rows[0].threadKey;
  }
  return threadKeyOf(m);
}
