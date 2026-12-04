/**
 * The sidebar avatar shows the photo the user uploaded (users.photo_url) before the sign-in
 * provider's picture. With the provider's first, an upload showed on the profile card and never
 * in the sidebar.
 */
import { avatarSources } from "@/components/shared/user-avatar";

describe("avatarSources", () => {
  it("tries the uploaded photo, then the provider photo, then Gravatar", () => {
    expect(avatarSources("https://cdn/upload.png", "https://idp/me.png", "https://gravatar/x")).toEqual([
      "https://cdn/upload.png",
      "https://idp/me.png",
      "https://gravatar/x",
    ]);
  });

  it("leaves out missing and blank sources", () => {
    expect(avatarSources(null, " ", "https://gravatar/x")).toEqual(["https://gravatar/x"]);
    expect(avatarSources(undefined, undefined, null)).toEqual([]);
  });
});
