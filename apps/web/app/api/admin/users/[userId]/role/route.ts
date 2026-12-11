import { db } from "@ever-hust/db";
import { accounts, users } from "@ever-hust/db/schema";
import { POCKET_ID_PROVIDER_ID } from "@ever-hust/auth/providers";
import { and, eq } from "drizzle-orm";
import type { NextResponse } from "next/server";
import { requireRole } from "../../../../../../lib/auth-roles";
import { roleComesFromPocketId } from "../../../../../../lib/role-source";
import { applyRateLimit } from "../../../../../../lib/rate-limit";
import { updateUserRoleSchema, parseBody } from "../../../../../../lib/api-schemas";
import {
  apiSuccess,
  apiBadRequest,
  apiNotFound,
  apiError,
  safeJsonParse,
} from "../../../../../../lib/api-response";

export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ userId: string }> },
) {
  let admin;
  try {
    admin = await requireRole("admin");
  } catch (response) {
    return response as NextResponse;
  }

  const rateLimited = applyRateLimit(admin.id, "adminWrite");
  if (rateLimited) return rateLimited;

  const { userId } = await params;

  if (!userId || typeof userId !== "string" || userId.length > 100) {
    return apiBadRequest("Invalid user ID");
  }

  // Prevent admins from demoting themselves
  if (userId === admin.id) {
    return apiBadRequest("You cannot change your own role");
  }

  const jsonResult = await safeJsonParse(req);
  if (!jsonResult.ok) return jsonResult.response;

  const validation = parseBody(updateUserRoleSchema, jsonResult.data);
  if (!validation.success) {
    return apiBadRequest(validation.error);
  }

  const { role } = validation.data;

  try {
    // Check that the target user exists
    const [targetUser] = await db
      .select({ id: users.id, name: users.name, email: users.email })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);

    if (!targetUser) {
      return apiNotFound("User not found");
    }

    // The next Pocket ID sign-in would put a raised role back from the user's groups. Lowering to user
    // stays allowed, so an admin can revoke access at once; the groups decide at the next sign-in.
    if (role !== "user") {
      const pocketIdAccounts = await db
        .select({ id: accounts.id })
        .from(accounts)
        .where(and(eq(accounts.userId, userId), eq(accounts.providerId, POCKET_ID_PROVIDER_ID)))
        .limit(1);
      if (roleComesFromPocketId(pocketIdAccounts.length > 0)) {
        return apiError("This user's role comes from Pocket ID groups; it can only be lowered to user here", 409);
      }
    }

    // Update the role
    await db
      .update(users)
      .set({ role, updatedAt: new Date() })
      .where(eq(users.id, userId));

    return apiSuccess({
      id: targetUser.id,
      name: targetUser.name,
      email: targetUser.email,
      role,
    });
  } catch (err) {
    console.error(
      "[api/admin/users/role] PATCH failed:",
      err instanceof Error ? err.message : err,
    );
    return apiError("Failed to update user role");
  }
}
