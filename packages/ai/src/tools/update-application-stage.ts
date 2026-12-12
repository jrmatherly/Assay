import { tool } from "ai";
import { z } from "zod";
import { PIPELINE_STAGES } from "../pipeline/stages";
import { setApplicationStage } from "../pipeline/set-stage";

/**
 * Move an application along the user's pipeline (spec #2 — Applications Kanban).
 *
 * Updates the user's own tracking stage (saved → applied → screening → interviewing → offer →
 * rejected/withdrawn). It waits for the user's Approve (.claude/rules/ai-chat.md, Tool approval):
 * the chat reads email and job postings, and the owner's rule is that no stage moves without a
 * click. `userId` is injected server-side.
 */
export const updateApplicationStageTool = tool({
  needsApproval: true,
  description:
    "Move a tracked application to a new pipeline stage (saved, applied, screening, interviewing, " +
    "offer, rejected, withdrawn). Use when the user says things like 'mark the Acme application as " +
    "interviewing' or 'I got an offer from X'. The user approves the move on a card.",
  inputSchema: z.object({
    applicationId: z
      .number()
      .int()
      .positive()
      .describe("The id of the application to move."),
    stage: z
      .enum(PIPELINE_STAGES)
      .describe("The new pipeline stage."),
    // injected server-side by the orchestrator
    userId: z.string().optional(),
  }),
  execute: async ({ applicationId, stage, userId }) => {
    if (!userId) {
      return { updated: false, applicationId, error: "Not authenticated." };
    }
    try {
      if (!(await setApplicationStage(userId, applicationId, stage))) {
        return {
          updated: false,
          applicationId,
          error: "Application not found (or it isn't yours).",
        };
      }
      return { updated: true, applicationId, stage };
    } catch (err) {
      console.error(
        "[update-application-stage] execute failed:",
        err instanceof Error ? err.message : err,
      );
      return {
        updated: false,
        applicationId,
        error: "Something went wrong while updating the application stage.",
      };
    }
  },
});
