import { hkdfSync } from "node:crypto";

// Rotating BETTER_AUTH_SECRET rotates this key, and the label keeps it from equalling any
// other key derived from that secret.
const APPROVAL_KEY_LABEL = "assay:tool-approval:v1";

/**
 * The key `streamText` signs each approval request with (`experimental_toolApprovalSecret`).
 * Without it a modified client could send back an approval for a tool call the model never
 * made, or for changed input. Derived from BETTER_AUTH_SECRET, which startup requires
 * (`apps/web/lib/startup-checks.ts`), so no new setting.
 *
 * Undefined when that secret is unset (unit tests, scripts): approval is still required,
 * only the signature check is off.
 */
export function toolApprovalSecret(): Uint8Array | undefined {
  const secret = process.env.BETTER_AUTH_SECRET;
  if (!secret) return undefined;
  return new Uint8Array(hkdfSync("sha256", secret, "", APPROVAL_KEY_LABEL, 32));
}
