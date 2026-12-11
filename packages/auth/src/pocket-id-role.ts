import type { UserRole } from "@ever-hust/db/schema";

/** Pocket ID group names (exact match on the group's `name`) that grant each role. */
export type PocketIdRoleGroups = { admin: string[]; recruiter: string[] };

const groupList = (value: string | undefined) =>
  (value ?? "").split(",").map((name) => name.trim()).filter(Boolean);

/**
 * The role groups from POCKET_ID_ADMIN_GROUPS and POCKET_ID_RECRUITER_GROUPS, or null when both are
 * unset or blank: then Pocket ID sets no role and caps no session.
 */
export function getPocketIdRoleGroups(
  env: Record<string, string | undefined> = process.env,
): PocketIdRoleGroups | null {
  const admin = groupList(env.POCKET_ID_ADMIN_GROUPS);
  const recruiter = groupList(env.POCKET_ID_RECRUITER_GROUPS);
  return admin.length || recruiter.length ? { admin, recruiter } : null;
}

/**
 * The role an ID token's `groups` claim grants: admin, then recruiter, then user. Null when the claim
 * is absent or not an array, which means leave the role alone; an empty array means `user`.
 */
export function roleFromGroups(groups: unknown, map: PocketIdRoleGroups): UserRole | null {
  if (!Array.isArray(groups)) return null;
  if (groups.some((g) => map.admin.includes(g))) return "admin";
  if (groups.some((g) => map.recruiter.includes(g))) return "recruiter";
  return "user";
}

/**
 * POCKET_ID_SESSION_MAX_HOURS, or 24 when it is unset, not a number, not positive or over 168: sessions
 * last 7 days anyway, and a huge value would make an invalid expiry date.
 */
export function getPocketIdSessionMaxHours(env: Record<string, string | undefined> = process.env): number {
  const hours = Number(env.POCKET_ID_SESSION_MAX_HOURS?.trim());
  return Number.isFinite(hours) && hours > 0 && hours <= 168 ? hours : 24;
}
