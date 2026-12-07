import { tool } from "ai";
import { z } from "zod";
import { db } from "@ever-hust/db";
import { users } from "@ever-hust/db";
import { eq } from "drizzle-orm";
import { MAX_PROFILE_SKILLS, MAX_PROFILE_SKILL_LENGTH } from "@ever-hust/utils";
import { cleanSkills } from "./candidate-skills";

export const savePreferencesTool = tool({
  description:
    "Save or update the user's job search preferences. Use this during onboarding or when the user explicitly updates their preferences. Merges with existing preferences.",
  inputSchema: z.object({
    // userId is injected server-side by the orchestrator — not LLM-provided
    userId: z.string().optional(),
    preferences: z
      .object({
        // Stored without a check against the web's userPreferencesSchema
        // (apps/web/lib/api-schemas.ts), which the profile page reads: keep each field's name,
        // type and enum values the same there.
        jobTypes: z
          .array(z.string().max(50))
          .max(10)
          .optional()
          .describe("Preferred job types: fulltime, parttime, contract, internship"),
        salaryMin: z
          .number()
          .int()
          .min(0)
          .max(10_000_000)
          .optional()
          .describe("Minimum desired annual salary in USD"),
        salaryMax: z
          .number()
          .int()
          .min(0)
          .max(10_000_000)
          .optional()
          .describe("Maximum desired annual salary in USD"),
        industries: z
          .array(z.string().max(200))
          .max(20)
          .optional()
          .describe("Preferred industries"),
        roleLevel: z
          .array(z.string().max(50))
          .max(10)
          .optional()
          .describe("Preferred role levels, one or more of: junior, mid, senior, lead, manager, executive"),
        locations: z
          .array(z.string().max(200))
          .max(20)
          .optional()
          .describe("Preferred job locations"),
        remotePreference: z
          .enum(["remote", "hybrid", "onsite", "any"])
          .optional()
          .describe("Remote work preference"),
        targetSkills: z
          .array(z.string().max(100))
          .max(MAX_PROFILE_SKILLS)
          .optional()
          .describe("Skills the user wants to use in their next role. Not skills they claim to have."),
        companySizes: z
          .array(z.enum(["startup", "small", "medium", "large", "enterprise"]))
          .max(5)
          .optional()
          .describe("Preferred company sizes, one or more"),
        timeline: z
          .enum(["immediately", "1-2-weeks", "1-month", "just-exploring"])
          .optional()
          .describe(
            "Job search timeline: immediately, 1-2-weeks (within 1-2 weeks), 1-month (within a month), just-exploring",
          ),
        dealBreakers: z
          .array(z.string().max(200))
          .max(10)
          .optional()
          .describe("Things the user wants to avoid"),
        targetRoles: z
          .array(z.string().max(200))
          .max(10)
          .optional()
          .describe("Job titles the user is aiming for, e.g. 'Staff Platform Engineer'"),
      })
      .describe("User preferences to save"),
    profileSkills: z
      .array(z.string().max(MAX_PROFILE_SKILL_LENGTH))
      .max(MAX_PROFILE_SKILLS)
      .optional()
      .describe(
        "Skills the user says they have. Added to their profile skills, which cover letters, résumés and job scores rely on. Skills they only want to use go in preferences.targetSkills. If the result lists profileSkillsNotAdded, the profile is full: tell the user those were not added and that they can remove skills on their Profile page.",
      ),
    markOnboardingComplete: z
      .boolean()
      .optional()
      .describe("Set to true to mark onboarding as completed"),
  }),
  execute: async ({ userId, preferences, profileSkills, markOnboardingComplete }) => {
    if (!userId) return { saved: false, error: "Not authenticated" };

    try {
    // Read the row under FOR UPDATE in the transaction that writes it back, so a concurrent
    // writer (a parallel tool call, a Settings save) cannot lose its keys to a stale copy.
    const { merged, skills, notAdded } = await db.transaction(async (tx) => {
      const existing = await tx
        .select({ preferences: users.preferences, skills: users.skills })
        .from(users)
        .where(eq(users.id, userId))
        .limit(1)
        .for("update");

      const existingPrefs =
        (existing[0]?.preferences as Record<string, unknown>) ?? {};

      const result = { ...existingPrefs, ...preferences };
      const { skills, notAdded } = profileSkills
        ? mergeSkills(existing[0]?.skills, profileSkills)
        : { skills: undefined, notAdded: [] };

      await tx
        .update(users)
        .set({
          preferences: result,
          updatedAt: new Date(),
          ...(skills ? { skills } : {}),
          ...(markOnboardingComplete ? { onboardingCompleted: true } : {}),
        })
        .where(eq(users.id, userId));

      return { merged: result, skills, notAdded };
    });

    return {
      saved: true,
      // As getUserProfile does: the result goes to the model and into traces.
      preferences: { ...merged, apiKeys: undefined },
      ...(skills ? { profileSkills: skills } : {}),
      ...(notAdded.length > 0 ? { profileSkillsNotAdded: notAdded } : {}),
      onboardingCompleted: !!markOnboardingComplete,
      message: markOnboardingComplete
        ? "Preferences saved and onboarding completed! Ready to find jobs."
        : "Preferences updated successfully.",
    };
    } catch (err) {
      console.error("[save-preferences] execute failed:", err instanceof Error ? err.message : err);
      return { saved: false, error: "Something went wrong while saving preferences. Please try again." };
    }
  },
});

/**
 * The profile skills with the new ones appended: anything stored that is not text skipped, HTML
 * stripped as the profile PATCH does, blanks and case duplicates dropped (the first spelling wins),
 * capped at the profile limit. `notAdded` lists the new skills the cap left out.
 */
function mergeSkills(stored: unknown, added: string[]): { skills: string[]; notAdded: string[] } {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of [...cleanSkills(stored), ...added]) {
    const skill = raw.replace(/<[^>]*>/g, "").trim();
    const key = skill.toLowerCase();
    if (!skill || seen.has(key)) continue;
    seen.add(key);
    out.push(skill);
  }
  return { skills: out.slice(0, MAX_PROFILE_SKILLS), notAdded: out.slice(MAX_PROFILE_SKILLS) };
}
