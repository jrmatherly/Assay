import type { NextResponse } from "next/server";
import { declineStageSuggestion, setApplicationStage } from "@ever-hust/ai";
import { requireSessionUser } from "../../../../../../lib/get-session-user";
import { applyRateLimit } from "../../../../../../lib/rate-limit";
import { apiSuccess, apiBadRequest, apiError, safeJsonParse } from "../../../../../../lib/api-response";
import { parseBody, stageSuggestionDecisionSchema } from "../../../../../../lib/api-schemas";
import { parsePositiveIntId } from "../../../../../../lib/id-param";

// POST /api/user/applications/[id]/suggestion — approve or decline the stage an email suggested.
export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  let user;
  try {
    user = await requireSessionUser();
  } catch (response) {
    return response as NextResponse;
  }
  const userId = user.id;

  const rateLimited = applyRateLimit(userId, "authenticated");
  if (rateLimited) return rateLimited;

  const { id: idRaw } = await params;
  const id = parsePositiveIntId(idRaw);
  if (id === null) {
    return apiBadRequest("Invalid application id");
  }

  const jsonResult = await safeJsonParse(req);
  if (!jsonResult.ok) return jsonResult.response;
  const validation = parseBody(stageSuggestionDecisionSchema, jsonResult.data);
  if (!validation.success) {
    return apiBadRequest(validation.error);
  }
  const { action, stage } = validation.data;

  try {
    // Each applies only while `stage` is still the pending suggestion.
    if (action === "approve") {
      if (await setApplicationStage(userId, id, stage, { onlyIfSuggested: true })) {
        return apiSuccess({ id, stage });
      }
    } else if (await declineStageSuggestion(userId, id, stage)) {
      return apiSuccess({ id, declined: true });
    }
    return apiError("This suggestion is no longer current", 409);
  } catch (err) {
    console.error(
      "[api/user/applications/[id]/suggestion] POST failed:",
      err instanceof Error ? err.message : err
    );
    return apiError("Failed to update the suggestion");
  }
}
