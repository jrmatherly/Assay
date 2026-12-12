/**
 * Owner's rule: email text never reaches Langfuse. Langfuse's `mask` sees only its own
 * `langfuse.*` attributes, never the AI SDK's `ai.*` ones, so the content is withheld here, for
 * every span of a trace that touched an inbox tool.
 */
import type { Context } from "@opentelemetry/api";
import { LangfuseSpanProcessor } from "@langfuse/otel";
import { INBOX_TOOL_NAMES } from "@ever-hust/ai/inbox/tool-names";

type Span = Parameters<LangfuseSpanProcessor["onStart"]>[0];
type ReadableSpan = Parameters<LangfuseSpanProcessor["onEnd"]>[0];

const MARK_MS = 10 * 60_000;
const MAX_MARKED = 5_000;
const CONTENT_ATTRIBUTES = [
  "ai.prompt",
  "ai.prompt.messages",
  "ai.response.text",
  "ai.response.object",
  "ai.response.reasoning",
  "ai.response.providerMetadata",
  "ai.response.toolCalls",
  "ai.toolCall.args",
  "ai.toolCall.result",
];
const SERIALIZED_ATTRIBUTES = ["ai.prompt", "ai.prompt.messages", "ai.response.toolCalls"];
const TOOL_NAME_MARKERS = INBOX_TOOL_NAMES.map((name) => `"toolName":"${name}"`);

/** Trace id to the time its mark expires, in insertion order, so the first key expires first. */
export const markedTraces = new Map<string, number>();

function touchesInbox(span: ReadableSpan): boolean {
  const { attributes } = span;
  if ((INBOX_TOOL_NAMES as readonly unknown[]).includes(attributes["ai.toolCall.name"])) return true;
  return SERIALIZED_ATTRIBUTES.some((key) => {
    const value = attributes[key];
    return typeof value === "string" && TOOL_NAME_MARKERS.some((marker) => value.includes(marker));
  });
}

function markTrace(traceId: string, now: number) {
  markedTraces.delete(traceId);
  // Only expired marks go: dropping a live one would export the rest of a live inbox trace.
  if (markedTraces.size >= MAX_MARKED) {
    for (const [id, expiry] of markedTraces) {
      if (expiry > now) break;
      markedTraces.delete(id);
    }
  }
  markedTraces.set(traceId, now + MARK_MS);
}

function isMarked(traceId: string, now: number): boolean {
  const expiry = markedTraces.get(traceId);
  if (expiry === undefined) return false;
  if (expiry > now) return true;
  markedTraces.delete(traceId);
  return false;
}

/** Deletes the content of a span that touched the inbox or belongs to a trace that did. */
export function withholdInboxContent(span: ReadableSpan, now = Date.now()): void {
  const { traceId } = span.spanContext();
  if (touchesInbox(span)) markTrace(traceId, now);
  else if (!isMarked(traceId, now)) return;
  // Deleted, never overwritten: Langfuse's media step parses ai.prompt as JSON and warns on text.
  for (const key of CONTENT_ATTRIBUTES) delete span.attributes[key];
  span.attributes["ai.telemetry.metadata.inboxWithheld"] = "true";
  // A provider error can quote the email it was sent.
  delete span.status.message;
  for (const event of span.events) {
    delete event.attributes?.["exception.message"];
    delete event.attributes?.["exception.stacktrace"];
  }
}

export class InboxSafeSpanProcessor extends LangfuseSpanProcessor {
  // A tool called in a later turn's first step ends before any span whose end shows the inbox,
  // but the root and step spans already hold the history's prompt when they start.
  override onStart(span: Span, parentContext: Context): void {
    if (touchesInbox(span)) markTrace(span.spanContext().traceId, Date.now());
    super.onStart(span, parentContext);
  }

  override onEnd(span: ReadableSpan): void {
    withholdInboxContent(span);
    super.onEnd(span);
  }
}
