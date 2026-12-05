import { APP_NAME } from "@ever-hust/utils";
import type { AuthProviders } from "./sign-in-options";

const TODAY: AuthProviders = { providers: ["linkedin"], emailPassword: true, guest: true };

/** "a", "a or b", "a, b or c". */
function orList(items: string[]): string {
  return items.length < 3 ? items.join(" or ") : `${items.slice(0, -1).join(", ")} or ${items.at(-1)}`;
}

/**
 * User-facing text for the `?error=` code Better Auth puts on the login URL
 * after a failed social sign-in (onAPIError.errorURL → /login). The wording
 * only names sign-in methods the deployment has turned on.
 */
export function authErrorMessage(
  code: string | null | undefined,
  { providers, emailPassword }: AuthProviders = TODAY,
): string | null {
  if (!code) return null;
  const pocketId = providers.includes("pocket-id");
  switch (code) {
    case "unable_to_link_account": {
      const ways = [
        ...(pocketId ? ["Pocket ID"] : []),
        ...(providers.includes("linkedin") ? ["LinkedIn"] : []),
        ...(emailPassword ? ["email"] : []),
      ];
      return ways.length > 0
        ? `No account found with that email. Sign in with ${orList(ways)} first, then connect other providers in Settings.`
        : "No account found with that email.";
    }
    case "unable_to_create_user":
      return emailPassword
        ? "We couldn't create your account with that provider. Please try again, or sign up with email below."
        : "We couldn't create your account with that provider. Please try again.";
    case "signup_disabled":
      return "This site isn't open to new accounts. Ask its administrator for access.";
    case "access_denied":
      return pocketId
        ? "Sign-in was cancelled or refused. If you should have access, ask the site's administrator."
        : "Sign-in was cancelled.";
    case "state_mismatch":
    case "please_restart_the_process":
      return "Your sign-in session expired. Please try again.";
    case "account_not_linked":
      return emailPassword
        ? `That account isn't linked to your ${APP_NAME} account yet. Sign in another way, then connect it in Settings.`
        : `That sign-in couldn't be linked to your existing ${APP_NAME} account. Ask the site's administrator for help.`;
    default:
      return "Sign-in failed. Please try again.";
  }
}
