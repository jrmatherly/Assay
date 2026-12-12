import { createHash } from "node:crypto";
import { db, emailMessages } from "@ever-hust/db";
import { and, asc, eq, inArray, isNotNull } from "drizzle-orm";

export type ThreadHeaders = { messageId: string | null; inReplyTo: string | null; references: string[] };

/** A Message-ID in the form `email_messages.message_id` stores it: angle brackets kept, whitespace trimmed. */
export function normId(id: string): string {
  return id.trim();
}

/** A key from the conversation's root id, never its subject, so two companies' "Your application" threads stay apart. */
export function threadKeyOf(m: ThreadHeaders): string | null {
  const root = m.references[0] ?? m.inReplyTo ?? m.messageId;
  if (!root) return null;
  return `t-${createHash("sha256").update(normId(root)).digest("hex").slice(0, 32)}`;
}

/** The oldest stored parent's key (a subject key from before this change included), else threadKeyOf. */
export async function resolveThreadKey(accountId: number, m: ThreadHeaders): Promise<string | null> {
  const parents = [...m.references, ...(m.inReplyTo ? [m.inReplyTo] : [])].map(normId);
  if (parents.length > 0) {
    const rows = await db
      .select({ threadKey: emailMessages.threadKey })
      .from(emailMessages)
      .where(and(eq(emailMessages.accountId, accountId), inArray(emailMessages.messageId, parents), isNotNull(emailMessages.threadKey)))
      .orderBy(asc(emailMessages.id))
      .limit(1);
    if (rows[0]?.threadKey) return rows[0].threadKey;
  }
  return threadKeyOf(m);
}
