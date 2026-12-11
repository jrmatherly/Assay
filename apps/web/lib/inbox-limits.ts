// Fixed values for the Inbox job-mail sync.

/** Envelopes (headers only) read per account per run. */
export const ENVELOPES_PER_RUN = 500;
/** Bytes of a message's source downloaded for its body. */
export const BODY_MAX_BYTES = 262_144;
/** Messages whose bodies are fetched and classified together. */
export const BODY_CHUNK_SIZE = 10;
/** Characters of body text stored per message. */
export const STORED_BODY_MAX_CHARS = 20_000;
/** How far back a first sync (or one after a UIDVALIDITY change) searches. */
export const FIRST_SYNC_LOOKBACK_DAYS = 180;
export const CRON_RUN_BUDGET_MS = 240_000;
export const CRON_ACCOUNT_BUDGET_MS = 45_000;
export const ON_DEMAND_BUDGET_MS = 50_000;
