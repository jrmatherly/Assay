import {
  APP_NAME,
  EVALUATION_DIMENSIONS,
  WORK_MODE_LABELS,
  jobSearchTerms,
  textMentionsSkill,
  workModeOf,
} from "@ever-hust/utils";
import { tool } from "ai";
import type { LanguageModel } from "ai";
import { z } from "zod";
import { db, jobs, users, evaluations } from "@ever-hust/db";
import { eq } from "drizzle-orm";
import {
  evaluationLlmPartSchema,
  evaluationArtifact,
  assertArtifact,
  generateValidatedObject,
  type EvaluationSummary,
} from "../structured";
import {
  resolveWeights,
  scoreComp,
  scoreRemote,
  scoreLevel,
  cvSkillOverlap,
  type CvOverlap,
  type RemotePreference,
  type CompScore,
  type DeterministicScore,
  LLM_KEYS,
} from "../evaluation/scoring";
import { detectTaxonomy } from "../evaluation/taxonomy";
import { assembleEvaluation } from "../evaluation/assemble";
import { assessPostingLegitimacy } from "../evaluation/legitimacy";
import { verifyDealBreakerHits } from "../evaluation/deal-breakers";
import { evaluationInputColumns, evaluationInputFingerprint } from "../evaluation/fingerprint";
import { getCompPack } from "../comp/packs";
import { allCandidateSkills } from "./candidate-skills";
import { candidateHeadline } from "./candidate-headline";
import { untrusted } from "../policy/untrusted";

export const evaluateJobInput = z.object({
  jobId: z
    .number()
    .int()
    .positive()
    .describe("The ID of the job to evaluate (from search results)."),
  weightOverride: z
    .record(z.string(), z.number().min(0).max(100))
    .optional()
    .describe(
      "Optional per-dimension weight overrides as percentages (e.g. boost 'comp' if pay matters most). Renormalized to 100; an invalid set falls back to defaults.",
    ),
  includeInterviewPlan: z
    .boolean()
    .optional()
    .default(false)
    .describe(
      "Include Block F (interview themes + STAR story seeds). Heavier — opt-in.",
    ),
  // userId is injected server-side by the orchestrator — never LLM-provided.
  userId: z.string().optional(),
});

type EvaluateJobInput = z.infer<typeof evaluateJobInput>;

export type EvaluateJobResult =
  | ({ evaluated: true; jobTitle: string; companyName: string | null } & EvaluationSummary)
  | { evaluated: false; jobId: number; error: string };

const EVAL_SYSTEM = [
  `You are ${APP_NAME}'s job-fit evaluator. You score how well ONE specific job fits ONE specific candidate, honestly.`,
  "Quality over quantity: be willing to recommend AGAINST applying when the fit is weak, and say plainly why.",
  "Ground every CV-match claim in the candidate's actual CV evidence — never invent experience, employers, numbers, titles, or skills. State gaps; do not paper over them.",
  "Use the deterministic facts you are given (comp/remote/level scores and the skill-overlap baseline) as fixed — do not re-derive them.",
  "Score each requested dimension 1–5 (5 best) with a one-sentence rationale, write the A–F blocks, and give a concise, honest recommendation.",
].join(" ");

function asStringArray(v: unknown): string[] {
  return Array.isArray(v)
    ? v.filter((x): x is string => typeof x === "string")
    : [];
}

function toNumber(v: unknown): number | null {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v))) {
    return Number(v);
  }
  return null;
}

function modelLabel(model: LanguageModel): string {
  if (typeof model === "string") return model;
  const m = model as { modelId?: string };
  return m.modelId ?? "unknown";
}

interface JobFacts {
  id: number;
  title: string;
  companyName: string | null;
  companyIndustry: string | null;
  description: string | null;
  skills: unknown;
  isRemote: boolean | null;
  workMode: string | null;
  jobLevel: string | null;
  locationCity: string | null;
  locationState: string | null;
  locationCountry: string | null;
  salaryMin: unknown;
  salaryMax: unknown;
  salaryCurrency: string | null;
  salaryInterval: string | null;
}

/**
 * The prompt and deal-breaker verification read this many description characters. At 3,000, 41% of
 * recent descriptions were cut, hiding a deal-breaker stated later in the posting.
 */
const EVALUATION_DESCRIPTION_CHARS = 6_000;

/** The job's own text as the prompt shows it: no server-derived line, no untrusted tag. */
function jobTextFields(job: JobFacts) {
  const location = [job.locationCity, job.locationState, job.locationCountry]
    .filter(Boolean)
    .join(", ");
  // The pay period goes next to the raw figures so they agree with the annualised Comp fact.
  const salaryUnit = [
    job.salaryCurrency,
    job.salaryInterval ? `(${job.salaryInterval})` : null,
  ]
    .filter(Boolean)
    .join(" ");
  const salaryMin = toNumber(job.salaryMin);
  const salaryMax = toNumber(job.salaryMax);
  return {
    description: (job.description ?? "").slice(0, EVALUATION_DESCRIPTION_CHARS),
    location,
    salary: `${salaryMin ?? "—"}–${salaryMax ?? "—"} ${salaryUnit}`,
    hasSalary: salaryMin != null || salaryMax != null,
  };
}

/** What a deal-breaker quote must come from (`verifyDealBreakerHits`). */
function jobText(job: JobFacts): string {
  const f = jobTextFields(job);
  return [job.title, job.companyName, job.companyIndustry, f.location, f.hasSalary ? f.salary : null, f.description]
    .filter(Boolean)
    .join("\n");
}

/**
 * Most postings list no skills, and a 0% overlap there made the model mark down a fit the description
 * shows. With no listed skills, say so and name the candidate's skills the posting's text mentions.
 */
function overlapLine(overlap: CvOverlap, title: string, description: string, candidateSkills: string[]): string {
  if (overlap.matched.length + overlap.missing.length > 0) {
    return `CV skill-overlap baseline: ${Math.round(overlap.ratio * 100)}% — matched: ${overlap.matched.slice(0, 20).join(", ") || "none"}; missing: ${overlap.missing.slice(0, 20).join(", ") || "none"}`;
  }
  const terms = new Set(jobSearchTerms({ title, description }));
  const mentioned = candidateSkills.filter((s) => textMentionsSkill(terms, s)).slice(0, 20);
  return `CV skill-overlap baseline: none — the posting lists no skills. Candidate skills the title or description mentions: ${mentioned.join(", ") || "none"}. Judge cv_match from the description.`;
}

function buildPrompt(input: {
  job: JobFacts;
  prefs: Record<string, unknown>;
  cv: Record<string, unknown>;
  jobFamily: string;
  archetype: string;
  comp: CompScore;
  remote: DeterministicScore;
  level: DeterministicScore;
  overlap: CvOverlap;
  includeInterviewPlan: boolean;
  dealBreakers: string[];
  userSkills: string[];
  headline: string | null;
}): string {
  const { job, prefs, cv, jobFamily, archetype, comp, remote, level, overlap, includeInterviewPlan, dealBreakers, userSkills, headline } = input;

  const experience = Array.isArray(cv.experience)
    ? (cv.experience as Record<string, unknown>[])
        .slice(0, 6)
        .map((e) => {
          const title = typeof e.title === "string" ? e.title : "role";
          const company = typeof e.company === "string" ? e.company : "a company";
          return `- ${title} at ${company}`;
        })
        .join("\n")
    : "(no parsed work history)";

  // Only skills the user has are claimed; skills they want to use are interest, on their own line.
  const promptSkills = allCandidateSkills(userSkills, cv.skills);
  const targetSkills = allCandidateSkills(prefs.targetSkills);
  const targetSalaryMin = toNumber(prefs.salaryMin);
  const targetSalaryMax = toNumber(prefs.salaryMax);

  const { description: jobDescription, location: jobLocation, salary } = jobTextFields(job);

  // Localized comp semantics (spec #19b) so Comp/Demand reasons correctly outside the US.
  const compPack = getCompPack(job.locationCountry);

  return [
    "## Candidate",
    `Headline: ${headline ?? "—"}`,
    `Summary: ${typeof cv.summary === "string" ? cv.summary.slice(0, 800) : "—"}`,
    `Target roles: ${asStringArray(prefs.targetRoles).join(", ") || "—"}`,
    `Role level: ${prefs.roleLevel ?? "—"}`,
    `Target industries: ${asStringArray(prefs.industries).join(", ") || "—"}`,
    `Remote preference: ${prefs.remotePreference ?? "any"}`,
    `Target salary: ${targetSalaryMin ?? "—"}–${targetSalaryMax ?? "—"}`,
    `Skills: ${promptSkills.slice(0, 40).join(", ") || "—"}`,
    `Skills they want to use (interest, not experience): ${targetSkills.slice(0, 40).join(", ") || "—"}`,
    `Work history:\n${experience}`,
    "",
    "## Job",
    `Title: ${job.title}`,
    `Company: ${job.companyName ?? "—"}${job.companyIndustry ? ` (${job.companyIndustry})` : ""}`,
    `Detected family / archetype: ${jobFamily} / ${archetype}`,
    `Level: ${job.jobLevel ?? "—"}`,
    // Derived by the server, so it is not in jobText and never backs a deal-breaker hit.
    `Location: ${jobLocation || "—"} · Work mode: ${WORK_MODE_LABELS[workModeOf(job)]}`,
    `Salary: ${salary}`,
    `Required skills: ${asStringArray(job.skills).join(", ") || "—"}`,
    `Description:\n${untrusted(jobDescription, "job posting") || "—"}`,
    "",
    "## Deterministic facts (fixed — do not re-derive)",
    `Comp dimension: ${comp.score5}/5 — ${comp.rationale} (budgetFit=${comp.budgetFit})`,
    `Remote dimension: ${remote.score5}/5 — ${remote.rationale}`,
    `Level dimension: ${level.score5}/5 — ${level.rationale}`,
    // The whole description, not the prompt's slice: jobSearchTerms caps the text itself.
    overlapLine(overlap, job.title, job.description ?? "", promptSkills),
    `Market comp semantics (${compPack.market}, ${compPack.currency}): statutory = ${compPack.statutoryComponents.join(", ")}; norms = ${compPack.norms.join(" ")}; equity = ${compPack.equityConvention}. Use these for the Comp/Demand block instead of US assumptions.`,
    "",
    ...(dealBreakers.length > 0
      ? ["## Deal-breakers", ...dealBreakers.map((b) => `- ${b}`), ""]
      : []),
    "## Your task",
    `Score these dimensions (1–5 + one-sentence rationale), using the keys exactly: ${LLM_KEYS.join(", ")}.`,
    ...EVALUATION_DIMENSIONS.filter((d) => d.source === "llm").map((d) => `- ${d.key}: ${d.prompt}`),
    "",
    "Then write the blocks:",
    "- roleSummary: what the role actually is, normalized from the JD.",
    "- cvMatch.evidence: map each key JD requirement to specific CV evidence (met true/false); cvMatch.gaps: honest gaps.",
    "- levelStrategy: seniority read + how to position.",
    "- compDemand.summary + budgetFit: salary vs market and the candidate's budget (reuse the comp fact).",
    "- customization: what to emphasize/tailor for this role.",
    includeInterviewPlan
      ? "- interviewPlan: 3–5 likely interview themes, each with a STAR story seed drawn from the candidate's real history."
      : "- Do NOT include interviewPlan.",
    "",
    "Finally, recommendation: a concise, honest verdict — if the fit is weak, recommend against applying and say why.",
    dealBreakers.length > 0
      ? "dealBreakerHits: for each deal-breaker above, report a hit only when the job text plainly shows it, with `breaker` written exactly as listed and `evidence` copied verbatim from the job text (title, company, location, salary or description), a short quote. Otherwise return an empty list. Do not infer a hit from what the posting leaves out."
      : "Return dealBreakerHits: [] (the candidate saved no deal-breakers).",
  ].join("\n");
}

/**
 * Core evaluation routine (spec #3). Pure orchestration over the tested deterministic core
 * + the LLM layer + persistence. Reusable by the tool, a read/refresh API route, and batch
 * evaluation (#19). `userId` and `model` are supplied by the caller (injected server-side).
 *
 * `abortSignal` cancels the paid LLM call: no call starts once it is aborted, and an in-flight one
 * is cancelled (the promise rejects). The provider may still bill the tokens it already produced.
 * An abort after the LLM answered does not stop the result from being saved.
 */
export async function runEvaluateJob(args: {
  jobId: number;
  userId: string;
  model: LanguageModel;
  weightOverride?: Record<string, number>;
  includeInterviewPlan?: boolean;
  abortSignal?: AbortSignal;
}): Promise<EvaluateJobResult> {
  const { jobId, userId, model, weightOverride, includeInterviewPlan = false, abortSignal } = args;

  const jobRows = await db
    .select({
      id: jobs.id,
      title: jobs.title,
      companyName: jobs.companyName,
      companyIndustry: jobs.companyIndustry,
      description: jobs.description,
      skills: jobs.skills,
      isRemote: jobs.isRemote,
      workMode: jobs.workMode,
      jobLevel: jobs.jobLevel,
      locationCity: jobs.locationCity,
      locationState: jobs.locationState,
      locationCountry: jobs.locationCountry,
      salaryMin: jobs.salaryMin,
      salaryMax: jobs.salaryMax,
      salaryCurrency: jobs.salaryCurrency,
      salaryInterval: jobs.salaryInterval,
      legitimacy: jobs.legitimacy,
      legitimacyReasons: jobs.legitimacyReasons,
    })
    .from(jobs)
    .where(eq(jobs.id, jobId))
    .limit(1);

  const job = jobRows[0];
  if (!job) return { evaluated: false, jobId, error: `Job ${jobId} was not found.` };

  const userRows = await db
    .select({ ...evaluationInputColumns })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);

  const user = userRows[0];
  if (!user) return { evaluated: false, jobId, error: "User not found." };

  const prefs = (user.preferences ?? {}) as Record<string, unknown>;
  const cv = (user.cvParsedData ?? {}) as Record<string, unknown>;
  const dealBreakers = asStringArray(prefs.dealBreakers);

  // Deterministic dimensions (server-computed; passed to the LLM as fixed facts).
  const userSkills = [...asStringArray(user.skills), ...asStringArray(cv.skills)];
  const overlap = cvSkillOverlap(userSkills, asStringArray(job.skills));
  const comp = scoreComp(
    {
      salaryMin: toNumber(job.salaryMin),
      salaryMax: toNumber(job.salaryMax),
      salaryInterval: job.salaryInterval,
    },
    { min: toNumber(prefs.salaryMin), max: toNumber(prefs.salaryMax) },
  );
  const remote = scoreRemote(workModeOf(job), (prefs.remotePreference ?? null) as RemotePreference);
  // `roleLevel` is saved as an array (onboarding / preferences API) but may also be a string.
  const level = scoreLevel(job.jobLevel, prefs.roleLevel);

  const { jobFamily, archetype } = detectTaxonomy({
    title: job.title,
    description: job.description,
  });

  const { weights } = resolveWeights({
    user: (prefs.evaluationWeights ?? null) as Record<string, number> | null,
    override: weightOverride ?? null,
  });

  // LLM-reasoned dimensions + A–F blocks + recommendation (model retries on schema mismatch).
  abortSignal?.throwIfAborted();
  const llmPart = await generateValidatedObject({
    model,
    schema: evaluationLlmPartSchema,
    schemaName: "JobEvaluation",
    schemaDescription:
      "Reasoned fit dimensions (1–5 + rationale), the A–F evaluation blocks, and an honest recommendation.",
    system: EVAL_SYSTEM,
    prompt: buildPrompt({
      job,
      prefs,
      cv,
      jobFamily,
      archetype,
      comp,
      remote,
      level,
      overlap,
      includeInterviewPlan,
      dealBreakers,
      userSkills: asStringArray(user.skills),
      headline: candidateHeadline(user.headline, cv),
    }),
    telemetry: { functionId: "evaluate-job", metadata: { userId, jobId } },
    abortSignal,
  });

  // Block G — posting legitimacy (spec #7): prefer the Ever Jobs corpus signal, else heuristic.
  const legitimacy = assessPostingLegitimacy({
    hasSalary: toNumber(job.salaryMin) != null || toNumber(job.salaryMax) != null,
    descriptionLength: job.description?.length ?? 0,
    corpusSignal: (job.legitimacy ?? null) as "verified" | "likely" | "uncertain" | null,
    corpusReasons: (job.legitimacyReasons ?? null) as string[] | null,
  });

  const dealBreakerHits = verifyDealBreakerHits(llmPart.dealBreakerHits, dealBreakers, jobText(job));
  const droppedHits = llmPart.dealBreakerHits.length - dealBreakerHits.length;
  if (droppedHits > 0) {
    console.warn("[evaluate-job] dropped unverified deal-breaker hits", { jobId, dropped: droppedHits });
  }

  const summary = assembleEvaluation({
    jobId,
    jobFamily,
    archetype,
    weights,
    deterministic: { comp, remote, level },
    llmPart,
    includeInterviewPlan,
    legitimacy,
    dealBreakerHits,
  });
  summary.blocks.inputFingerprint = evaluationInputFingerprint(user);

  // Validate the artifact before persistence (throws in dev/test, degrades in prod).
  const artifact = assertArtifact(
    evaluationArtifact,
    evaluationArtifact.build(summary, llmPart.recommendation),
  );

  const row = {
    score: artifact.summary.score,
    score5: artifact.summary.score5,
    band: artifact.summary.band,
    jobFamily: artifact.summary.jobFamily,
    archetype: artifact.summary.archetype,
    schemaVersion: artifact.schemaVersion,
    dimensions: artifact.summary.dimensions,
    blocks: artifact.summary.blocks,
    recommendation: artifact.summary.recommendation,
    modelUsed: modelLabel(model),
    weightsUsed: weights,
  };

  await db
    .insert(evaluations)
    .values({ userId, jobId, ...row })
    .onConflictDoUpdate({
      target: [evaluations.userId, evaluations.jobId],
      set: { ...row, updatedAt: new Date() },
    });

  return {
    evaluated: true,
    jobTitle: job.title,
    companyName: job.companyName,
    ...artifact.summary,
  };
}

export const evaluateJobTool = tool({
  description:
    "Evaluate how well a specific job fits THIS user. Returns a 0–100 fit score, a 1–5 band " +
    "(apply_now / worth_it / specific_reason / not_recommended), an A–F breakdown (role summary, " +
    "CV-match evidence + gaps, level strategy, comp & demand, customization plan, optional interview " +
    "plan), and an honest recommendation that may advise AGAINST applying. Use when the user asks " +
    "'is this worth it / a good fit / should I apply', or to rank jobs by fit. Surface 'not_recommended' honestly.",
  inputSchema: evaluateJobInput,
  execute: async (input): Promise<EvaluateJobResult> => {
    const { jobId, weightOverride, includeInterviewPlan, userId } =
      input as EvaluateJobInput;
    const model = (input as { model?: LanguageModel }).model;
    if (!userId) return { evaluated: false, jobId, error: "Not authenticated." };
    if (!model) {
      return { evaluated: false, jobId, error: "No model available for evaluation." };
    }
    try {
      return await runEvaluateJob({
        jobId,
        userId,
        model,
        weightOverride,
        includeInterviewPlan,
      });
    } catch (err) {
      console.error(
        "[evaluate-job] execute failed:",
        err instanceof Error ? err.message : err,
      );
      return {
        evaluated: false,
        jobId,
        error: "Something went wrong while evaluating this job. Please try again.",
      };
    }
  },
});
