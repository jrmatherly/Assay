/**
 * What a Profile card says when the settings route refuses a save. A 429 says nothing here:
 * RateLimitInterceptor already toasts every one.
 */
import { saveErrorMessage } from "../save-error";

const GENERIC = "Couldn't save. Please try again.";

describe("saveErrorMessage", () => {
  it("shows the route's reason for a 400, else the generic message", () => {
    expect(saveErrorMessage(400, { error: "preferences.companySizes.0: Invalid option" })).toBe(
      "preferences.companySizes.0: Invalid option",
    );
    expect(saveErrorMessage(400, {})).toBe(GENERIC);
    expect(saveErrorMessage(400, { error: "" })).toBe(GENERIC);
  });

  it("asks to sign in again for a 401", () => {
    expect(saveErrorMessage(401, null)).toBe("Your session has ended. Sign in again to save.");
  });

  it("stays quiet for a 429", () => {
    expect(saveErrorMessage(429, { error: "Too many requests" })).toBeNull();
  });

  // A proxy's HTML 502 has no JSON body; the card reads it as null.
  it("shows the generic message for anything else, a missing body included", () => {
    expect(saveErrorMessage(500, { error: "Internal" })).toBe(GENERIC);
    expect(saveErrorMessage(502, null)).toBe(GENERIC);
  });
});
