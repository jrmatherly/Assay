/** The chat tools that return email text. The Langfuse span processor withholds every trace that touches one. */
export const INBOX_TOOL_NAMES = ["getInboxThreads", "getInboxThread"] as const;
