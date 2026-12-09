import type { NextResponse } from "next/server";
import { requireSessionUser } from "../../../../lib/get-session-user";
import { applyRateLimit } from "../../../../lib/rate-limit";
import { apiSuccess, apiBadRequest, apiError } from "../../../../lib/api-response";
import { recommendedJobsQuerySchema } from "../../../../lib/api-schemas";
import { selectBestForMe } from "../../../../lib/best-for-me";

/**
 * "Best for me" recommendations (spec #3 — personalised ranking), ordered by `selectBestForMe` and
 * narrowed by the Jobs page's filter bar.
 * Authenticated + user-scoped: the evaluation join is keyed to the signed-in user, so one user
 * never sees another's scores.
 */
export async function GET(req: Request) {
  let user;
  try {
    user = await requireSessionUser();
  } catch (response) {
    return response as NextResponse;
  }

  const rateLimited = applyRateLimit(user.id, "authenticated");
  if (rateLimited) return rateLimited;

  const url = new URL(req.url);
  const queryParsed = recommendedJobsQuerySchema.safeParse(Object.fromEntries(url.searchParams.entries()));
  if (!queryParsed.success) {
    return apiBadRequest("Invalid query parameters");
  }
  const { limit, offset, scoredOnly, postedWithin, ...filters } = queryParsed.data;

  try {
    const { rows, total, profileEmpty, autoEvaluate } = await selectBestForMe(user.id, {
      limit,
      offset,
      scoredOnly,
      filters: { ...filters, postedWithinDays: postedWithin },
    });
    return apiSuccess(
      {
        jobs: rows,
        total,
        limit,
        offset,
        hasMore: offset + rows.length < total,
        profileEmpty,
        autoEvaluate,
      },
      { cacheSeconds: 0, isPrivate: true },
    );
  } catch (err) {
    console.error(
      "[api/user/recommended-jobs] GET failed:",
      err instanceof Error ? err.message : err,
    );
    return apiError("Failed to load recommendations");
  }
}
