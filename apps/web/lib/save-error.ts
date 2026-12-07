/** What a Profile card says when PATCH /api/user/settings refuses a save. */

const GENERIC = "Couldn't save. Please try again.";

/** The message to toast, or null when there is nothing to add (RateLimitInterceptor toasts every 429). */
export function saveErrorMessage(status: number, body: unknown): string | null {
  if (status === 429) return null;
  if (status === 401) return "Your session has ended. Sign in again to save.";
  if (status === 400) {
    const error = (body as { error?: unknown } | null)?.error;
    if (typeof error === "string" && error.length > 0) return error;
  }
  return GENERIC;
}

export class SaveError extends Error {
  constructor(readonly userMessage: string | null) {
    super(userMessage ?? "Save refused");
    this.name = "SaveError";
  }
}

/** Throws a SaveError for a refused response; a body that is not JSON reads as null. */
export async function throwIfRefused(res: Response): Promise<void> {
  if (res.ok) return;
  const body: unknown = await res.json().catch(() => null);
  throw new SaveError(saveErrorMessage(res.status, body));
}

/** The toast text for a failed save, or null to stay quiet. */
export function errorToast(error: unknown): string | null {
  return error instanceof SaveError ? error.userMessage : GENERIC;
}
