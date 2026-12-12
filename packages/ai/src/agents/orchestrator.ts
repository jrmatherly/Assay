import {
  streamText,
  stepCountIs,
  type ModelMessage,
  type StreamTextResult,
} from "ai";
import type { LanguageModel } from "ai";
import { recordChatUsage } from "../credits";
import { DEFAULT_MAX_OUTPUT_TOKENS, type FallbackState } from "../credit-fallback";
import {
  searchJobsTool,
  updateFiltersTool,
  favoriteJobTool,
  getJobDetailsTool,
  getUserProfileTool,
  savePreferencesTool,
  generateCoverLetterTool,
  createAlertTool,
  applyJobTool,
  submitAnswersTool,
  interviewPrepTool,
  companyResearchTool,
  resumeBuilderTool,
  salaryInsightsTool,
  evaluateJobTool,
  marketInsightsTool,
  updateApplicationStageTool,
  funnelAnalyticsTool,
  followUpSuggestionsTool,
  recordFollowUpTool,
  learnPreferenceTool,
  draftCoverLetterTool,
  tailorResumeTool,
  negotiationBriefTool,
  companyDeepDiveTool,
  draftOutreachTool,
  careerAdvisorTool,
  captureWritingStyleTool,
  prepInterviewTool,
  batchEvaluateTool,
  applyCopilotTool,
  getInboxThreadsTool,
  getInboxThreadTool,
} from "../tools";
import { checkSearchLimit, checkCoverLetterLimit, checkEvaluationLimit } from "../rate-limit";
import { toolModelForTurn } from "../tool-model";
import { BATCH_EVAL_MAX_CONCURRENCY, EVALUATIONS_FREE_PER_DAY } from "../policy/limits";
import { getOrchestratorPrompt } from "../prompts";
import { freeLimitGuidance } from "../payments";
import { toolApprovalSecret } from "../policy/chat-tool-approval";

/** Maximum agentic tool-use steps the orchestrator may take per chat turn. */
const MAX_AI_STEPS_PER_TURN = 5;

/** What the inbox tools return while the free fallback model answers: it never gets inbox content. */
export const INBOX_WITHHELD_RESULT = {
  connected: false,
  found: false,
  error: "The inbox cannot be read while the free fallback model is answering. Tell the user to try again later.",
};

interface OrchestratorOptions {
  model: LanguageModel;
  messages: ModelMessage[];
  userId: string;
  /** Whether the user has an active paid subscription (skips tool-level rate limits). */
  isSubscribed?: boolean;
  /** Selected catalog model key (for credit pricing). */
  modelKey?: string;
  /** When true, debit credits for this call (platform/Hust model, not BYOK). */
  meterCredits?: boolean;
  /** Set by the model wrapper when a free fallback model answered (see credit-fallback.ts). */
  fallbackState?: FallbackState;
  /** The member's organization AI config: custom prompt, appended to the base prompt. */
  orgSystemPrompt?: string;
  /** The member's organization AI config: sampling temperature. */
  temperature?: number;
  /** The member's organization AI config: max tokens per model response. */
  maxOutputTokens?: number;
  /** A client disconnect or Stop aborts the provider call. */
  abortSignal?: AbortSignal;
}

export async function createOrchestratorStream({
  model,
  messages,
  userId,
  isSubscribed = false,
  modelKey,
  meterCredits = false,
  fallbackState,
  orgSystemPrompt,
  temperature,
  maxOutputTokens,
  abortSignal,
}: OrchestratorOptions): Promise<StreamTextResult<any, any>> {
  // Fetch system prompt from Langfuse (falls back to hardcoded default)
  const { text: basePrompt, langfusePrompt } =
    await getOrchestratorPrompt();

  // An org admin's custom prompt is added after the base prompt, never in
  // place of it, so the tool and safety instructions still apply.
  const orgInstructions = orgSystemPrompt?.trim();
  const systemPrompt = orgInstructions
    ? `${basePrompt}\n\nOrganization instructions:\n${orgInstructions}`
    : basePrompt;

  // Tools make their own model calls: billed like the chat's steps, and cancelled with the turn.
  const toolModel = toolModelForTurn(model, {
    meter: meterCredits ? { userId, modelKey, fallbackState } : undefined,
    abortSignal,
  });

  const evaluationLimitReached = {
    error:
      `The user has reached their free-tier evaluation limit (${EVALUATIONS_FREE_PER_DAY} a day). ` +
      freeLimitGuidance("evaluations", "a day"),
    limitType: "evaluations",
    remaining: 0,
    requiresUpgrade: true,
  };

  return streamText({
    model,
    system: systemPrompt,
    messages,
    // Org temperature; left out when unset so the provider default applies.
    ...(temperature != null ? { temperature } : {}),
    // With no org value the Anthropic provider would ask for 128,000 output tokens.
    maxOutputTokens: maxOutputTokens ?? DEFAULT_MAX_OUTPUT_TOKENS,
    abortSignal,
    // Meter credit usage for platform (Hust) model calls. BYOK calls use the
    // user's own key and are not charged. Never throws into the stream.
    onFinish: meterCredits
      ? async ({ usage, steps }) => {
          // A free model answered because platform credits ran out: the user did
          // not get (and must not pay for) the selected model. If credits ran out
          // mid-turn, the earlier paid steps go unbilled too — in the user's favour.
          if (fallbackState?.usedFallback) return;
          try {
            // A tool-calling turn runs several model steps, and each one re-sends
            // the system prompt, the history and the tool results. `usage` is only
            // the last step, so bill the sum of every step. Sum `steps` rather than
            // read `totalUsage`: the two match when the turn ends normally, but when
            // a later step throws (a provider 5xx, a context-length 400) the SDK
            // still calls onFinish for the steps that finished and leaves
            // `totalUsage` empty, which would bill nothing.
            let inputTokens = 0;
            let outputTokens = 0;
            for (const stepUsage of steps?.length ? steps.map((s) => s.usage) : [usage]) {
              const u = stepUsage as
                | { inputTokens?: number; outputTokens?: number; promptTokens?: number; completionTokens?: number }
                | undefined;
              inputTokens += u?.inputTokens ?? u?.promptTokens ?? 0;
              outputTokens += u?.outputTokens ?? u?.completionTokens ?? 0;
            }
            await recordChatUsage({ userId, modelKey, inputTokens, outputTokens });
          } catch (err) {
            console.error(
              "[credits] failed to record chat usage:",
              err instanceof Error ? err.message : err,
            );
          }
        }
      : undefined,
    // Enable telemetry for Langfuse tracing (OTEL-based)
    experimental_telemetry: {
      isEnabled: true,
      functionId: "orchestrator-chat",
      metadata: {
        userId,
        isSubscribed: String(isSubscribed),
        // Link this generation to the exact Langfuse prompt version
        ...(langfusePrompt
          ? { langfusePrompt: JSON.stringify(langfusePrompt) }
          : {}),
      },
    },
    // Signs each approval request, so a client can only approve a call the model made.
    experimental_toolApprovalSecret: toolApprovalSecret(),
    tools: {
      searchJobs: {
        ...searchJobsTool,
        execute: async (params: any, execOptions: any) => {
          // Enforce free-tier search limit
          if (!isSubscribed) {
            const { allowed, remaining } = await checkSearchLimit(userId);
            if (!allowed) {
              return {
                error:
                  "The user has reached their free-tier search limit (5 searches/day). " +
                  // No upgrade advice while Pro is not on sale (payments.ts).
                  freeLimitGuidance("searches", "a day"),
                limitType: "searches",
                remaining: 0,
                requiresUpgrade: true,
              };
            }
          }
          return searchJobsTool.execute!(params, execOptions);
        },
      },
      updateFilters: updateFiltersTool,
      favoriteJob: {
        ...favoriteJobTool,
        execute: async (params: any, execOptions: any) => {
          return favoriteJobTool.execute!(
            { ...params, userId },
            execOptions
          );
        },
      },
      getJobDetails: getJobDetailsTool,
      getUserProfile: {
        ...getUserProfileTool,
        execute: async (_params: any, execOptions: any) => {
          return getUserProfileTool.execute!(
            { userId },
            execOptions
          );
        },
      },
      savePreferences: {
        ...savePreferencesTool,
        execute: async (params: any, execOptions: any) => {
          return savePreferencesTool.execute!(
            { ...params, userId },
            execOptions
          );
        },
      },
      generateCoverLetter: {
        ...generateCoverLetterTool,
        execute: async (params: any, execOptions: any) => {
          // Enforce free-tier cover letter limit
          if (!isSubscribed) {
            const { allowed, remaining } = await checkCoverLetterLimit(userId);
            if (!allowed) {
              return {
                error:
                  "The user has reached their free-tier cover letter limit (1 per week). " +
                  freeLimitGuidance("cover letters", "a week"),
                limitType: "coverLetters",
                remaining: 0,
                requiresUpgrade: true,
                generated: false,
              };
            }
          }
          return generateCoverLetterTool.execute!(
            { ...params, userId },
            execOptions
          );
        },
      },
      createAlert: {
        ...createAlertTool,
        execute: async (params: any, execOptions: any) => {
          return createAlertTool.execute!(
            { ...params, userId },
            execOptions
          );
        },
      },
      applyJob: {
        ...applyJobTool,
        execute: async (params: any, execOptions: any) => {
          return applyJobTool.execute!(
            { ...params, userId },
            execOptions
          );
        },
      },
      submitAnswers: {
        ...submitAnswersTool,
        execute: async (params: any, execOptions: any) => {
          return submitAnswersTool.execute!(
            { ...params, userId },
            execOptions
          );
        },
      },
      interviewPrep: {
        ...interviewPrepTool,
        execute: async (params: any, execOptions: any) => {
          return interviewPrepTool.execute!(
            { ...params, userId },
            execOptions
          );
        },
      },
      companyResearch: companyResearchTool,
      resumeBuilder: {
        ...resumeBuilderTool,
        execute: async (params: any, execOptions: any) => {
          return resumeBuilderTool.execute!(
            { ...params, userId },
            execOptions
          );
        },
      },
      salaryInsights: salaryInsightsTool,
      marketInsights: marketInsightsTool,
      updateApplicationStage: {
        ...updateApplicationStageTool,
        execute: async (params: any, execOptions: any) => {
          return updateApplicationStageTool.execute!(
            { ...params, userId },
            execOptions
          );
        },
      },
      funnelAnalytics: {
        ...funnelAnalyticsTool,
        execute: async (_params: any, execOptions: any) => {
          return funnelAnalyticsTool.execute!({ userId }, execOptions);
        },
      },
      followUpSuggestions: {
        ...followUpSuggestionsTool,
        execute: async (_params: any, execOptions: any) => {
          return followUpSuggestionsTool.execute!({ userId }, execOptions);
        },
      },
      recordFollowUp: {
        ...recordFollowUpTool,
        execute: async (params: any, execOptions: any) => {
          return recordFollowUpTool.execute!({ ...params, userId }, execOptions);
        },
      },
      getInboxThreads: {
        ...getInboxThreadsTool,
        execute: async (params: any, execOptions: any) => {
          if (fallbackState?.usedFallback) return INBOX_WITHHELD_RESULT;
          return getInboxThreadsTool.execute!({ ...params, userId }, execOptions);
        },
      },
      getInboxThread: {
        ...getInboxThreadTool,
        execute: async (params: any, execOptions: any) => {
          if (fallbackState?.usedFallback) return INBOX_WITHHELD_RESULT;
          return getInboxThreadTool.execute!({ ...params, userId }, execOptions);
        },
      },
      learnPreference: {
        ...learnPreferenceTool,
        execute: async (params: any, execOptions: any) => {
          return learnPreferenceTool.execute!({ ...params, userId }, execOptions);
        },
      },
      evaluateJob: {
        ...evaluateJobTool,
        execute: async (params: any, execOptions: any) => {
          if (!isSubscribed && !(await checkEvaluationLimit(userId)).allowed) {
            return { evaluated: false, jobId: params.jobId, ...evaluationLimitReached };
          }
          // Inject userId + the resolved model server-side (never LLM-provided).
          return evaluateJobTool.execute!(
            { ...params, userId, model: toolModel },
            execOptions
          );
        },
      },
      draftCoverLetter: {
        ...draftCoverLetterTool,
        execute: async (params: any, execOptions: any) => {
          // The same weekly limit as generateCoverLetter: both write a cover letter.
          if (!isSubscribed && !(await checkCoverLetterLimit(userId)).allowed) {
            return {
              error:
                "The user has reached their free-tier cover letter limit (1 per week). " +
                freeLimitGuidance("cover letters", "a week"),
              limitType: "coverLetters",
              remaining: 0,
              requiresUpgrade: true,
            };
          }
          return draftCoverLetterTool.execute!(
            { ...params, userId, model: toolModel },
            execOptions
          );
        },
      },
      tailorResume: {
        ...tailorResumeTool,
        execute: async (params: any, execOptions: any) => {
          return tailorResumeTool.execute!({ ...params, userId, model: toolModel }, execOptions);
        },
      },
      negotiationBrief: {
        ...negotiationBriefTool,
        execute: async (params: any, execOptions: any) => {
          return negotiationBriefTool.execute!({ ...params, userId, model: toolModel }, execOptions);
        },
      },
      companyDeepDive: {
        ...companyDeepDiveTool,
        execute: async (params: any, execOptions: any) => {
          return companyDeepDiveTool.execute!({ ...params, userId, model: toolModel }, execOptions);
        },
      },
      draftOutreach: {
        ...draftOutreachTool,
        execute: async (params: any, execOptions: any) => {
          return draftOutreachTool.execute!({ ...params, userId, model: toolModel }, execOptions);
        },
      },
      careerAdvisor: {
        ...careerAdvisorTool,
        execute: async (params: any, execOptions: any) => {
          return careerAdvisorTool.execute!({ ...params, userId, model: toolModel }, execOptions);
        },
      },
      captureWritingStyle: {
        ...captureWritingStyleTool,
        execute: async (params: any, execOptions: any) => {
          return captureWritingStyleTool.execute!({ ...params, userId }, execOptions);
        },
      },
      prepInterview: {
        ...prepInterviewTool,
        execute: async (params: any, execOptions: any) => {
          return prepInterviewTool.execute!({ ...params, userId, model: toolModel }, execOptions);
        },
      },
      batchEvaluate: {
        ...batchEvaluateTool,
        execute: async (params: any, execOptions: any) => {
          if (isSubscribed) {
            return batchEvaluateTool.execute!({ ...params, userId, model: toolModel }, execOptions);
          }
          // Each job counts as one evaluation; stop counting at the first refusal.
          const eligible: number[] = params.jobIds.slice(0, BATCH_EVAL_MAX_CONCURRENCY);
          const allowed: number[] = [];
          for (const jobId of eligible) {
            if (!(await checkEvaluationLimit(userId)).allowed) break;
            allowed.push(jobId);
          }
          // Sliced here, so the tool cannot see what the cap dropped.
          const skippedOverCap = params.jobIds.length - eligible.length;
          if (allowed.length === 0) return { evaluated: false, skippedOverCap, ...evaluationLimitReached };
          const result = await batchEvaluateTool.execute!(
            { ...params, jobIds: allowed, userId, model: toolModel },
            execOptions,
          );
          if (allowed.length === eligible.length) return { ...result, skippedOverCap };
          // A note, not `error`: the jobs counted were evaluated, and the tool's own error stays.
          return {
            ...result,
            skippedOverCap,
            skippedOverLimit: eligible.length - allowed.length,
            limitType: "evaluations",
            limitNote: evaluationLimitReached.error,
          };
        },
      },
      applyCopilot: {
        ...applyCopilotTool,
        execute: async (params: any, execOptions: any) => {
          return applyCopilotTool.execute!({ ...params, userId, model: toolModel }, execOptions);
        },
      },
    },
    stopWhen: stepCountIs(MAX_AI_STEPS_PER_TURN),
  });
}
