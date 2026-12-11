/// <reference lib="es2024.string" />
import { APICallError, RetryError, generateText } from "ai";
import { getInboxClassifierModel } from "../model-router";
import { UNTRUSTED_CONTENT_RULE, untrusted } from "../policy/untrusted";

export type InboxCategory = "offer" | "rejection" | "interview" | "scheduling" | "recruiter" | "application" | "other";
export type InboxConfidence = "low" | "medium" | "high";
export interface InboxClassification {
  category: InboxCategory;
  confidence: InboxConfidence;
}
export type InboxClassifyResult =
  | { kind: "labelled"; classification: InboxClassification }
  /** Neither model key is set: the caller stores the mail unlabelled. */
  | { kind: "no-model" }
  /** "error": the call failed or timed out. "unparseable": the reply did not parse, or the model refused. */
  | { kind: "failed"; reason: "error" | "unparseable" };

export const INBOX_CATEGORIES: readonly InboxCategory[] = [
  "offer",
  "rejection",
  "interview",
  "scheduling",
  "recruiter",
  "application",
  "other",
];
const CONFIDENCES: readonly InboxConfidence[] = ["low", "medium", "high"];

/** Body characters the model reads. */
export const CLASSIFIER_BODY_CHARS = 4_000;
/** From and Subject characters the model reads: a sender sets both, at any length. */
export const CLASSIFIER_HEADER_CHARS = 1_000;
/** One hung call must not outlast the sync cron, which checks its deadline only between calls. */
export const CLASSIFIER_TIMEOUT_MS = 20_000;

// Measured wording from the prototype: do not reword. The parser ignores isJobPipeline.
export const INBOX_CLASSIFIER_SYSTEM = `You classify one email from a job seeker's inbox by what it means for this recipient's own job search.
Categories:
- offer: a job offer made to this person, or the paperwork for it
- rejection: this person's application or candidacy is declined, or the role they applied to is closed
- interview: invites, confirms or changes an interview, screen, assessment or interview round for this person
- scheduling: asks this person to pick, confirm or change a time for a call or interview
- recruiter: outreach about a role this person has not applied to
- application: confirms this person applied
- other: anything else, including job alerts, newsletters, career advice, marketing, scams and non-job mail
Judge what the email does, not which words it uses. Reply with only JSON: {"isJobPipeline": <true if it is about this person's own application or candidacy at a specific employer>, "category": "<one category>", "confidence": "low|medium|high"}`;

/** Classify one email with Claude Haiku 5.5. Never throws. */
export async function classifyInboxEmail(input: {
  from: string | null;
  subject: string | null;
  body: string;
}): Promise<InboxClassifyResult> {
  const route = getInboxClassifierModel();
  if (!route) return { kind: "no-model" };

  let text: string;
  try {
    ({ text } = await generateText({
      model: route.model,
      system: `${INBOX_CLASSIFIER_SYSTEM}\n\n${UNTRUSTED_CONTENT_RULE}`,
      prompt: untrusted(
        `From: ${(input.from ?? "").slice(0, CLASSIFIER_HEADER_CHARS)}\nSubject: ${(input.subject ?? "").slice(0, CLASSIFIER_HEADER_CHARS)}\n\n${input.body.slice(0, CLASSIFIER_BODY_CHARS)}`.toWellFormed(),
        "email",
      ),
      providerOptions: route.providerOptions,
      maxRetries: 1,
      maxOutputTokens: 1024,
      abortSignal: AbortSignal.timeout(CLASSIFIER_TIMEOUT_MS),
      experimental_telemetry: { isEnabled: false },
    }));
  } catch (err) {
    // The error's message can quote the email, so log its name only.
    // An abort rejects with a DOMException, which can fail `instanceof Error` across realms.
    const name = (err as { name?: unknown } | null)?.name;
    console.warn(`[inbox] Classifier call failed: ${typeof name === "string" ? name : "unknown"}`);
    return { kind: "failed", reason: isProxyRefusal(err) ? "unparseable" : "error" };
  }

  const category = /"category"\s*:\s*"(\w+)"/.exec(text)?.[1] as InboxCategory | undefined;
  const confidence = /"confidence"\s*:\s*"(\w+)"/.exec(text)?.[1] as InboxConfidence | undefined;
  if (!category || !INBOX_CATEGORIES.includes(category) || !confidence || !CONFIDENCES.includes(confidence)) {
    return { kind: "failed", reason: "unparseable" };
  }
  return { kind: "labelled", classification: { category, confidence } };
}

/**
 * CLIProxyAPI answers a Claude refusal with a 400 whose error message starts "claude refusal". The
 * direct API returns it as empty text, which is unparseable, so the proxy's form must count the same way.
 * Only the message prefix counts: a body can echo request text.
 */
function isProxyRefusal(err: unknown): boolean {
  const e = RetryError.isInstance(err) ? err.lastError : err;
  return APICallError.isInstance(e) && e.statusCode === 400 && e.message.startsWith("claude refusal");
}
