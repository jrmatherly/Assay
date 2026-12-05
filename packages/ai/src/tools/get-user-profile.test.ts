/**
 * The getUserProfile result goes to the model and, with Langfuse on, into traces. It carries no
 * email: nothing in the chat needs it.
 */
const mockRow: Record<string, unknown> = {
  id: "user-1",
  name: "Ada Lovelace",
  email: "ada@example.com",
  headline: "Engineer",
  location: "London",
  skills: ["TypeScript"],
  preferences: { apiKeys: { anthropic: "ciphertext" }, remote: true },
  onboardingCompleted: true,
  photoUrl: null,
  cvParsedData: { headline: "Engineer", email: "cv@example.com", phone: "123", rawText: "..." },
};

jest.mock("@ever-hust/db", () => ({
  users: new Proxy({}, { get: (_t, column) => column }),
  db: {
    // Returns only the selected columns, as Drizzle does.
    select: (projection: Record<string, string>) => ({
      from: () => ({
        where: () => ({
          limit: async () => [
            Object.fromEntries(Object.entries(projection).map(([key, column]) => [key, mockRow[column]])),
          ],
        }),
      }),
    }),
  },
}));
jest.mock("drizzle-orm", () => ({ eq: jest.fn() }));

import { getUserProfileTool } from "./get-user-profile";
import { runTool } from "./__tests__/run-tool";

async function run() {
  return (await runTool(getUserProfileTool, { userId: "user-1" })) as Record<
    string,
    unknown
  >;
}

describe("getUserProfileTool result", () => {
  it("has no email key", async () => {
    const result = await run();
    expect(result.found).toBe(true);
    expect(result).not.toHaveProperty("email");
    expect(JSON.stringify(result)).not.toContain("@example.com");
  });

  it("keeps the fields the chat uses", async () => {
    const result = await run();
    expect(result).toMatchObject({ id: "user-1", name: "Ada Lovelace", headline: "Engineer", onboardingCompleted: true });
    expect(result.preferences).toEqual({ apiKeys: undefined, remote: true });
  });

  // The profile skills already hold the CV's skills (the upload merges them in), so sending both
  // made the model count each skill twice.
  it("sends one skills list: the profile's, and the CV's only when the profile has none", async () => {
    const saved = { skills: mockRow.skills, cvParsedData: mockRow.cvParsedData };
    try {
      mockRow.skills = ["TypeScript", "Go"];
      mockRow.cvParsedData = { headline: "Engineer", skills: ["TypeScript", "Golang"] };
      let result = await run();
      expect(result.skills).toEqual(["TypeScript", "Go"]);
      expect(result.cvParsedData).not.toHaveProperty("skills");

      mockRow.skills = [];
      result = await run();
      expect((result.cvParsedData as { skills?: string[] }).skills).toEqual(["TypeScript", "Golang"]);
    } finally {
      Object.assign(mockRow, saved);
    }
  });
});
