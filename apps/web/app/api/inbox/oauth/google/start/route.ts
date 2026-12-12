import type { NextResponse } from "next/server";
import { NextResponse as Res } from "next/server";
import { requireNonGuestUser } from "../../../../../../lib/get-session-user";
import { applyRateLimit } from "../../../../../../lib/rate-limit";
import { apiBadRequest, apiError } from "../../../../../../lib/api-response";
import { gmailOauthConfigured, buildAuthUrl, signState } from "../../../../../../lib/gmail-oauth";

/** GET — begin Gmail OAuth: redirect the signed-in user to Google consent. */
export async function GET() {
  let user;
  try {
    user = await requireNonGuestUser();
  } catch (response) {
    return response as NextResponse;
  }
  const rl = applyRateLimit(user.id, "authenticated");
  if (rl) return rl;

  if (!gmailOauthConfigured()) {
    return apiBadRequest(
      "Gmail one-click connect isn't enabled on this server yet. You can connect Gmail now with an app password instead.",
    );
  }
  let state: string;
  try {
    state = signState(user.id);
  } catch {
    return apiError("Gmail one-click connect isn't available right now.", 503);
  }
  return Res.redirect(buildAuthUrl(state));
}
