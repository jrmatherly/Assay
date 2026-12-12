export type ReplyMessage = {
  id: number;
  direction: "inbound" | "outbound";
  fromAddr: string | null;
  replyTo: string | null;
  toAddrs: string | null;
};

/** The bare address of `Name <a@b>`, or the text itself. */
export function emailOf(addr: string | null): string {
  if (!addr) return "";
  const m = addr.match(/<([^>]+)>/);
  return (m?.[1] ?? addr).trim();
}

/** Who a reply goes to: the newest inbound message's Reply-To, else its From; with none, the newest outbound message's recipient. */
export function replyTarget(t: { subject: string | null; messages: ReplyMessage[] }): {
  to: string;
  subject: string;
  replyToMessageId: number | null;
} {
  const newestFirst = [...t.messages].reverse();
  const newestInbound = newestFirst.find((m) => m.direction === "inbound");
  const target = newestInbound ?? newestFirst.find((m) => m.direction === "outbound");
  const to = newestInbound ? emailOf(newestInbound.replyTo || newestInbound.fromAddr) : emailOf(target?.toAddrs ?? null);
  const subject = t.subject?.toLowerCase().startsWith("re:") ? t.subject : `Re: ${t.subject ?? ""}`;
  return { to, subject, replyToMessageId: target?.id ?? null };
}
