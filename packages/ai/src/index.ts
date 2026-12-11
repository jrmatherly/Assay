export { getModelForUser, getModelWithSelection, resolveModelSelection } from "./model-router";
export { INBOX_CATEGORIES, classifyInboxEmail } from "./inbox/classify-email";
export type {
  InboxCategory,
  InboxConfidence,
  InboxClassification,
  InboxClassifyResult,
} from "./inbox/classify-email";
export type { ModelForUserOptions, ModelSelection } from "./model-router";
export { FREE_FALLBACK_MODEL_ID } from "./credit-fallback";
export type { FallbackState } from "./credit-fallback";
export { createOrchestratorStream } from "./agents/orchestrator";
export { toolModelForTurn } from "./tool-model";
export {
  checkSearchLimit,
  checkCoverLetterLimit,
  checkEvaluationLimit,
  checkAutoEvaluationLimit,
  peekSearchLimit,
  peekCoverLetterLimit,
  peekEvaluationLimit,
  peekAutoEvaluationLimit,
} from "./rate-limit";
export {
  CREDITS_PER_USD,
  PLAN_MONTHLY_CREDITS,
  CREDIT_PACKS,
  costInCredits,
  creditsToUsd,
  currentPeriodKey,
  getCreditBalance,
  recordChatUsage,
  ensureMonthlyGrant,
  grantCredits,
  stripeTopUpKey,
  getRecentCreditTransactions,
  getCreditsSpentThisPeriod,
} from "./credits";
export type { CreditPackId } from "./credits";
export { getOrchestratorPrompt, getPrompt } from "./prompts";
export { evaluationInputColumns, evaluationInputFingerprint } from "./evaluation/fingerprint";
export { remoteFit } from "./evaluation/scoring";
export type { PromptMeta } from "./prompts";
export { getOrgAiConfig, mergeOrgConfig } from "./org-config";
export type { OrgAiConfigRow, MergedAiConfig } from "./org-config";

// Structured-output / machine-summary contract (spec #5)
export {
  defineArtifact,
  assertArtifact,
  ArtifactValidationError,
  runValidatedGeneration,
  generateValidatedObject,
  EVALUATION_SCHEMA_VERSION,
  evaluationArtifact,
  evaluationSummarySchema,
  evaluationLlmPartSchema,
  evaluationBlocksSchema,
  evaluationDimensionSchema,
  evaluationBandSchema,
  budgetFitSchema,
} from "./structured";
export type {
  Artifact,
  ArtifactDefinition,
  AssertOptions,
  GenerateValidatedOptions,
  EvaluationSummary,
  EvaluationLlmPart,
  EvaluationBlocks,
  EvaluationDimension,
  EvaluationBand,
  DimensionSource,
} from "./structured";

// Ethical-guardrail policy primitives (spec #6)
export * from "./policy";
export {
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
  runEvaluateJob,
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
} from "./tools";

// Application pipeline stages (spec #2)
export {
  PIPELINE_STAGES,
  STAGE_LABELS,
  ACTIVE_STAGES,
  TERMINAL_STAGES,
  isValidStage,
  isTerminalStage,
} from "./pipeline/stages";
export type { PipelineStage } from "./pipeline/stages";
export { setApplicationStage, declineStageSuggestion } from "./pipeline/set-stage";

// Batch-evaluation planner (spec #19) — consumed by the Trigger.dev background task
export { planBatchEvaluation } from "./evaluation/batch";
export type { BatchPlan, BatchCandidate } from "./evaluation/batch";
