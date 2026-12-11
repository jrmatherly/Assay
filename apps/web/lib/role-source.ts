import { getPocketIdRoleGroups } from "@ever-hust/auth/pocket-id-role";

/**
 * Whether a user's role comes from their Pocket ID groups: true for a user with a Pocket ID account
 * while role groups are set, since every Pocket ID sign-in rewrites the role from the groups claim.
 */
export function roleComesFromPocketId(
  hasPocketIdAccount: boolean,
  env: Record<string, string | undefined> = process.env,
): boolean {
  return hasPocketIdAccount && getPocketIdRoleGroups(env) !== null;
}
