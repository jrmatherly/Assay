import { NextResponse } from "next/server";
import {
  getEnabledSocialProviders,
  isEmailPasswordEnabled,
  isGuestEnabled,
} from "@ever-hust/auth/providers";

/**
 * GET /api/auth-providers — public. The social sign-in providers this
 * deployment has credentials for, and whether email and password and guest
 * sign-in are on, so the screens only offer what works. Read per request:
 * these come from the runtime env, not the build.
 */
export const dynamic = "force-dynamic";

export function GET() {
  return NextResponse.json(
    {
      providers: getEnabledSocialProviders(),
      emailPassword: isEmailPasswordEnabled(),
      guest: isGuestEnabled(),
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
