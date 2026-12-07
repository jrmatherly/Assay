/**
 * savePreferences merges the new preferences into users.preferences. The AI SDK runs the tool
 * calls of one step in parallel, and the Settings page writes the same JSON, so the row must be
 * read under FOR UPDATE inside the transaction that writes it back: a plain SELECT does not
 * block another writer, and the later write would put back a stale copy of the other's keys.
 */
jest.mock("@ever-hust/db", () =>
  require("./__tests__/fake-users-db").fakeDbModule(),
);
jest.mock("drizzle-orm", () => ({ eq: jest.fn() }));

import { fakeUsers, resetFakeUsers } from "./__tests__/fake-users-db";
import { savePreferencesTool } from "./save-preferences";
import type { InferToolInput } from "ai";
import { runTool } from "./__tests__/run-tool";

const run = (input: InferToolInput<typeof savePreferencesTool>) =>
  runTool(savePreferencesTool, input);

describe("savePreferencesTool", () => {
  beforeEach(() =>
    resetFakeUsers({ writingStyle: { formality: 0.4 }, aiModel: "m" }),
  );

  it("requires auth", async () => {
    const r = await run({ preferences: { jobTypes: ["fulltime"] } });
    expect(r).toEqual({ saved: false, error: "Not authenticated" });
    expect(fakeUsers.calls).toEqual([]);
  });

  it("reads the row under FOR UPDATE in the transaction that writes it", async () => {
    const r = await run({
      userId: "u1",
      preferences: { jobTypes: ["fulltime"] },
    });

    expect(r).toMatchObject({ saved: true });
    expect(fakeUsers.calls).toEqual([
      "transaction",
      "tx select for update",
      "tx update preferences,updatedAt",
    ]);
  });

  it("keeps the keys it did not change and can mark onboarding complete", async () => {
    const r = await run({
      userId: "u1",
      preferences: { jobTypes: ["contract"] },
      markOnboardingComplete: true,
    });

    expect(r).toMatchObject({ saved: true, onboardingCompleted: true });
    expect(fakeUsers.row).toMatchObject({
      onboardingCompleted: true,
      preferences: {
        writingStyle: { formality: 0.4 },
        aiModel: "m",
        jobTypes: ["contract"],
      },
    });
    expect(fakeUsers.calls).toEqual([
      "transaction",
      "tx select for update",
      "tx update onboardingCompleted,preferences,updatedAt",
    ]);
  });

  it("adds skills the user has to the profile skills, without case duplicates or HTML", async () => {
    fakeUsers.row!.skills = ["React"];

    const r = await run({
      userId: "u1",
      preferences: { targetSkills: ["Rust"] },
      profileSkills: ["react", "<b>Go</b>", "  "],
    });

    expect(r).toMatchObject({ saved: true, profileSkills: ["React", "Go"] });
    expect(fakeUsers.row).toMatchObject({
      skills: ["React", "Go"],
      preferences: { targetSkills: ["Rust"] },
    });
    expect(fakeUsers.row!.preferences).not.toHaveProperty("skills");
    expect(fakeUsers.calls).toEqual([
      "transaction",
      "tx select for update",
      "tx update preferences,skills,updatedAt",
    ]);
  });

  it("caps the profile skills at the profile limit, keeping the ones already there", async () => {
    fakeUsers.row!.skills = Array.from({ length: 99 }, (_, i) => `s${i}`);

    await run({ userId: "u1", preferences: {}, profileSkills: ["A", "B"] });

    const skills = fakeUsers.row!.skills as string[];
    expect(skills).toHaveLength(100);
    expect(skills[98]).toBe("s98");
    expect(skills[99]).toBe("A");
  });

  it("skips a stored skill that is not text", async () => {
    fakeUsers.row!.skills = [42, "React", null];

    const r = await run({ userId: "u1", preferences: {}, profileSkills: ["Go"] });

    expect(r).toMatchObject({ saved: true });
    expect(fakeUsers.row!.skills).toEqual(["React", "Go"]);
  });

  it("reports skills the profile limit left out", async () => {
    const full = Array.from({ length: 100 }, (_, i) => `s${i}`);
    fakeUsers.row!.skills = [...full];

    const r = await run({ userId: "u1", preferences: {}, profileSkills: ["A", "B", "s1"] });

    expect(r).toMatchObject({ saved: true, profileSkillsNotAdded: ["A", "B"] });
    expect(fakeUsers.row!.skills).toEqual(full);
  });

  it("reports nothing left out when every skill fits", async () => {
    fakeUsers.row!.skills = ["React"];
    const r = await run({ userId: "u1", preferences: {}, profileSkills: ["Go"] });
    expect(r).not.toHaveProperty("profileSkillsNotAdded");
  });

  it("keeps stored API keys and leaves them out of the result the model sees", async () => {
    resetFakeUsers({ apiKeys: { anthropic: "enc:v1:secret" } });

    const r = await run({ userId: "u1", preferences: { jobTypes: ["contract"] } });

    expect(JSON.stringify(r)).not.toContain("enc:v1:secret");
    expect(r).toMatchObject({ saved: true, preferences: { jobTypes: ["contract"] } });
    expect(fakeUsers.row).toMatchObject({
      preferences: { apiKeys: { anthropic: "enc:v1:secret" }, jobTypes: ["contract"] },
    });
  });
});
