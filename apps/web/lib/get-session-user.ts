import { auth } from "@ever-hust/auth";
import { headers } from "next/headers";
import { NextResponse } from "next/server";

export async function getSessionUser() {
  let session;
  try {
    session = await auth.api.getSession({
      headers: await headers(),
    });
  } catch (error) {
    // Auth infrastructure failure (DB down, corrupt cookie, etc.) — treat as
    // unauthenticated rather than letting the error propagate to callers that
    // assume the thrown value is always a NextResponse.
    console.error(
      "[get-session-user] Auth session check failed:",
      error instanceof Error ? error.message : error,
    );
    return null;
  }

  if (!session?.user?.id) {
    return null;
  }

  return session.user;
}

/**
 * Helper that returns the user or throws a 401 response.
 * Use in API routes that require authentication.
 */
export async function requireSessionUser() {
  const user = await getSessionUser();
  if (!user) {
    throw NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  return user;
}

/**
 * Like `requireSessionUser`, but throws a 403 for a guest (anonymous) session.
 * Use in routes a throwaway account must not reach, such as the inbox.
 */
export async function requireNonGuestUser() {
  const user = await requireSessionUser();
  if (user.isAnonymous === true) {
    throw NextResponse.json({ error: "Create an account to use the Inbox" }, { status: 403 });
  }
  return user;
}
