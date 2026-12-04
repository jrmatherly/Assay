import { authErrorMessage } from "../auth-errors";

describe("authErrorMessage", () => {
  it("is null when there is no error", () => {
    expect(authErrorMessage(null)).toBeNull();
    expect(authErrorMessage("")).toBeNull();
  });

  it("explains a failed account creation and offers email sign-up", () => {
    expect(authErrorMessage("unable_to_create_user")).toMatch(/couldn't create your account.*email/);
  });

  it("explains a cancelled provider consent", () => {
    expect(authErrorMessage("access_denied")).toBe("Sign-in was cancelled.");
  });

  it("falls back to a generic message for unknown codes", () => {
    expect(authErrorMessage("something_new")).toBe("Sign-in failed. Please try again.");
  });

  describe("with the deployment's sign-in options", () => {
    const today = { providers: ["linkedin" as const], emailPassword: true, guest: true };
    const pocketOnly = { providers: ["pocket-id" as const], emailPassword: false, guest: false };

    it("keeps today's wording for today's options", () => {
      for (const code of ["unable_to_link_account", "unable_to_create_user", "access_denied", "account_not_linked"]) {
        expect(authErrorMessage(code, today)).toBe(authErrorMessage(code));
      }
    });

    it.each(["unable_to_link_account", "unable_to_create_user", "account_not_linked"])(
      "%s names neither LinkedIn nor email when both are off",
      (code) => {
        const message = authErrorMessage(code, pocketOnly);
        expect(message).not.toMatch(/linkedin|(with|or) email/i);
        expect(message).not.toMatch(/sign in another way/i);
      },
    );

    it("names Pocket ID as a way in when it is on", () => {
      expect(authErrorMessage("unable_to_link_account", pocketOnly)).toMatch(/Pocket ID/);
    });

    it("explains signup_disabled", () => {
      expect(authErrorMessage("signup_disabled", pocketOnly)).toMatch(/new accounts/);
      expect(authErrorMessage("signup_disabled")).not.toBe("Sign-in failed. Please try again.");
    });

    it("reads access_denied as a refusal when Pocket ID is the provider", () => {
      expect(authErrorMessage("access_denied", pocketOnly)).toMatch(/refused/);
    });
  });
});
