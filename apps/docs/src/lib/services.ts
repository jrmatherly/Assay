import type { Operator } from "./operator.ts";

type Op = Pick<Operator, "smtpProvider">;

const EMAIL = "the site's email (verification, password reset, alerts, invitations and reminders)";

/** One sentence per service id in DOCS_DATA_SERVICES: who receives what, and why (spec D17). */
export const SERVICES: Record<string, string | ((op: Op) => string)> = {
  cloudflare:
    "Cloudflare, which sits in front of the site and sees every request in transit: your IP address, the pages you open and what you send. It may set a security cookie.",
  "pocket-id":
    "Pocket ID, the sign-in service, which runs on the operator's own servers. It holds your sign-in account and sends this site your email address, name, picture and the names of your Pocket ID groups when you sign in. The groups can decide your role on this site.",
  anthropic:
    "Anthropic, which receives your chat messages, the results of the chat's tools, the text of a CV you upload and the text of possible job mail from a connected mailbox, to answer you, to read the CV and to label the mail.",
  openrouter:
    "OpenRouter, which receives your chat messages, the results of the chat's tools and the text of possible job mail from a connected mailbox, to pass them to an AI model and return its answer, and to label the mail.",
  "langfuse-self-hosted":
    "Langfuse, an AI tracing service that runs on the operator's own servers, on the same servers as the database and its backups. It records prompts, replies, tool results and your user id, to find and fix problems.",
  smtp: (op) => {
    if (!op.smtpProvider) throw new Error("DOCS_SMTP_PROVIDER is required when DOCS_DATA_SERVICES lists smtp");
    return `${op.smtpProvider}, which sends ${EMAIL} and receives your email address and each message.`;
  },
  resend: `Resend, which sends ${EMAIL} and receives your email address and each message.`,
  supabase: "Supabase, which stores the CV files you upload in private storage and your profile picture in public storage.",
  "google-maps":
    "Google Maps Platform, which draws the job map and receives the location text you type into the job filter, to suggest places.",
  stripe:
    "Stripe, which handles payments and receives your email address, user id and plan. Card details go to Stripe and never reach this site.",
};

/** The privacy page's recipient sentences for the deployment's service ids, in the order given. */
export function recipients(ids: string[], op: Op): string[] {
  if (!ids.length) throw new Error("DOCS_DATA_SERVICES lists no services");
  return ids.map((id) => {
    if (!Object.hasOwn(SERVICES, id))
      throw new Error(`${id} has no recipient sentence. Add one to apps/docs/src/lib/services.ts (spec D17).`);
    const sentence = SERVICES[id]!;
    return typeof sentence === "function" ? sentence(op) : sentence;
  });
}
