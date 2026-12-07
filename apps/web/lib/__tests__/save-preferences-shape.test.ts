/**
 * users.preferences is one JSON column with two writers: PATCH /api/user/settings, validated by
 * userPreferencesSchema, and the savePreferences chat tool, which checks its input against its own
 * schema only.
 * The profile page reads the web schema's shape, so a field the tool spells or types differently
 * is either shown nowhere or breaks the page (a text roleLevel threw on `.join`). Whatever the
 * tool accepts must parse through the web schema. Names, list-or-text types and enum values are
 * compared; length and count limits are not.
 */
jest.mock("@ever-hust/db", () => ({ db: {}, users: {} }));

import type { z } from "zod";
import { savePreferencesTool } from "@ever-hust/ai/tools/save-preferences";
import { userPreferencesSchema } from "../api-schemas";

const toolSchema = savePreferencesTool.inputSchema as z.ZodObject<{
  preferences: z.ZodObject<z.ZodRawShape>;
}>;
const toolFields = toolSchema.shape.preferences.shape;
const webFields = userPreferencesSchema.shape;

const optionsOf = (field: unknown): string[] => {
  let schema = field as { options?: string[]; unwrap?: () => unknown; element?: unknown };
  while (!schema.options) {
    schema = (schema.unwrap ? schema.unwrap() : schema.element) as typeof schema;
  }
  return [...schema.options].sort();
};

describe("savePreferences tool input against userPreferencesSchema", () => {
  it("stores a full tool input in the shape the web reads", () => {
    const input = toolSchema.parse({
      preferences: {
        jobTypes: ["fulltime", "contract"],
        salaryMin: 80000,
        salaryMax: 200000,
        industries: ["Technology"],
        roleLevel: ["senior", "lead"],
        locations: ["Austin"],
        remotePreference: "remote",
        targetSkills: ["TypeScript"],
        targetRoles: ["Staff Platform Engineer"],
        companySizes: ["startup", "medium"],
        timeline: "1-2-weeks",
        dealBreakers: ["No relocation"],
      },
    });

    expect(Object.keys(input.preferences).sort()).toEqual(Object.keys(toolFields).sort());
    expect(userPreferencesSchema.strict().safeParse(input.preferences).success).toBe(true);
  });

  it("has no field the web schema lacks", () => {
    expect(Object.keys(webFields)).toEqual(expect.arrayContaining(Object.keys(toolFields)));
  });

  it.each(["remotePreference", "companySizes", "timeline"] as const)(
    "allows the same %s values as the web schema",
    (field) => {
      expect(optionsOf(toolFields[field])).toEqual(optionsOf(webFields[field]));
    },
  );

  it.each([
    ["a text role level", { roleLevel: "senior" }],
    ["a text company size", { companySizes: "medium" }],
    ["a timeline outside the four values", { timeline: "exploring" }],
  ])("refuses %s", (_name, preferences) => {
    expect(toolSchema.safeParse({ preferences }).success).toBe(false);
  });
});
