import { z } from "zod";
import { asSchema } from "ai";
import {
  EVALUATION_SCHEMA_VERSION,
  evaluationArtifact,
  evaluationSummarySchema,
  evaluationLlmPartSchema,
} from "./evaluation";
import { LLM_KEYS } from "../../evaluation/scoring";

function validBlocks() {
  return {
    roleSummary: "Backend role building payment services.",
    cvMatch: {
      evidence: [
        { requirement: "5y backend", cvEvidence: "6y at Acme on payments", met: true },
      ],
      gaps: ["No Kubernetes experience stated"],
    },
    levelStrategy: "Position as senior; lead a recent migration.",
    compDemand: { summary: "Within market band for the metro.", budgetFit: "good_fit" as const },
    customization: "Emphasize payments + reliability.",
  };
}

function validSummary() {
  return {
    jobId: 42,
    score: 82,
    score5: 4.6,
    band: "apply_now" as const,
    jobFamily: "Software Eng",
    archetype: "Backend",
    dimensions: [
      {
        key: "north_star",
        weight: 25,
        score5: 5,
        rationale: "Direct match to target backend role.",
        source: "llm" as const,
      },
      {
        key: "comp",
        weight: 10,
        score5: 4,
        rationale: "Top-half of market for the metro.",
        source: "deterministic" as const,
      },
    ],
    blocks: validBlocks(),
    recommendation: "Strong fit — apply.",
  };
}

describe("evaluationSummarySchema", () => {
  it("accepts a well-formed summary", () => {
    expect(evaluationSummarySchema.safeParse(validSummary()).success).toBe(true);
  });

  it("rejects an out-of-range score", () => {
    expect(
      evaluationSummarySchema.safeParse({ ...validSummary(), score: 140 }).success,
    ).toBe(false);
  });

  it("rejects an unknown band", () => {
    expect(
      evaluationSummarySchema.safeParse({ ...validSummary(), band: "maybe" }).success,
    ).toBe(false);
  });

  it("rejects a non-integer jobId", () => {
    expect(
      evaluationSummarySchema.safeParse({ ...validSummary(), jobId: 1.5 }).success,
    ).toBe(false);
  });

  it("rejects a dimension score5 outside 1..5", () => {
    const bad = validSummary();
    bad.dimensions[0]!.score5 = 6;
    expect(evaluationSummarySchema.safeParse(bad).success).toBe(false);
  });

  it("rejects an invalid budgetFit enum", () => {
    const bad = validSummary();
    (bad.blocks.compDemand as { budgetFit: string }).budgetFit = "nope";
    expect(evaluationSummarySchema.safeParse(bad).success).toBe(false);
  });

  it("allows an optional interview plan", () => {
    const withPlan = validSummary();
    (withPlan.blocks as { interviewPlan?: unknown }).interviewPlan = [
      { theme: "System design", starSeed: "Describe the payments migration." },
    ];
    expect(evaluationSummarySchema.safeParse(withPlan).success).toBe(true);
  });
});

describe("evaluationLlmPartSchema", () => {
  const allDims = () =>
    LLM_KEYS.map((key) => ({ key, score5: 4, rationale: "Clear signal." }));
  const part = (dimensions: unknown[]) => ({
    dimensions,
    blocks: validBlocks(),
    recommendation: "Worth applying.",
    dealBreakerHits: [],
  });

  it("accepts one score for each reasoned dimension", () => {
    expect(evaluationLlmPartSchema.safeParse(part(allDims())).success).toBe(true);
  });

  it("accepts a key in another case and stores it lowercase", () => {
    const dims = allDims().map((d) => (d.key === "north_star" ? { ...d, key: "North_Star" } : d));
    const parsed = evaluationLlmPartSchema.parse(part(dims));
    expect(parsed.dimensions.map((d) => d.key)).toEqual(LLM_KEYS);
  });

  it("asks the provider for nothing Claude's structured output refuses", () => {
    const dims = z.toJSONSchema(evaluationLlmPartSchema, { io: "input" }).properties!
      .dimensions as { minItems?: number };
    expect(dims.minItems ?? 0).toBeLessThanOrEqual(1);
  });

  it("rejects a missing dimension, which would otherwise score a silent neutral 3", () => {
    const dims = allDims().filter((d) => d.key !== "culture");
    expect(evaluationLlmPartSchema.safeParse(part(dims)).success).toBe(false);
  });

  it("rejects a duplicated dimension standing in for a missing one", () => {
    const dims = allDims().map((d) => (d.key === "culture" ? { ...d, key: "growth" } : d));
    expect(evaluationLlmPartSchema.safeParse(part(dims)).success).toBe(false);
  });

  it("rejects a key that is not a reasoned dimension", () => {
    const dims = [...allDims(), { key: "comp", score5: 5, rationale: "Pays well." }];
    expect(evaluationLlmPartSchema.safeParse(part(dims)).success).toBe(false);
  });

  it("rejects an empty dimensions array", () => {
    const part = {
      dimensions: [],
      blocks: validBlocks(),
      recommendation: "x",
      dealBreakerHits: [],
    };
    expect(evaluationLlmPartSchema.safeParse(part).success).toBe(false);
  });
});

describe("evaluationLlmPartSchema deal-breaker hits", () => {
  const part = (extra: Record<string, unknown>) => ({
    dimensions: LLM_KEYS.map((key) => ({ key, score5: 4, rationale: "Clear signal." })),
    blocks: validBlocks(),
    recommendation: "Worth applying.",
    ...extra,
  });

  // A fallback model that ignores strict output must not fail the evaluation over this list.
  it("an omitted list reads as empty", () => {
    expect(evaluationLlmPartSchema.parse(part({})).dealBreakerHits).toEqual([]);
    expect(evaluationLlmPartSchema.parse(part({ dealBreakerHits: null })).dealBreakerHits).toEqual([]);
    expect(evaluationLlmPartSchema.parse(part({ dealBreakerHits: [] })).dealBreakerHits).toEqual([]);
  });

  it("takes a breaker and a quote", () => {
    const hit = { breaker: "No travel", evidence: "travel 50% of the time" };
    expect(evaluationLlmPartSchema.parse(part({ dealBreakerHits: [hit] })).dealBreakerHits).toEqual([hit]);
  });

  it("leaves an over-long quote and an eleventh hit to the verifier", () => {
    const long = { breaker: "No travel", evidence: "x".repeat(301) };
    const many = Array.from({ length: 11 }, (_, i) => ({ breaker: `B${i}`, evidence: "travel 50%" }));
    expect(evaluationLlmPartSchema.safeParse(part({ dealBreakerHits: [long] })).success).toBe(true);
    expect(evaluationLlmPartSchema.parse(part({ dealBreakerHits: many })).dealBreakerHits).toHaveLength(11);
  });
});

// @ai-sdk/anthropic sends the schema as Claude native structured output only when it has no open
// object and at most MAX_OPTIONAL_PROPERTIES (10 in 3.0.146) optional properties, and Claude
// answers 400 to a minItems above 1.
describe("evaluationLlmPartSchema as the provider receives it", () => {
  type Node = Record<string, unknown>;
  function walk(node: unknown, visit: (n: Node) => void): void {
    if (Array.isArray(node)) return node.forEach((n) => walk(n, visit));
    if (node === null || typeof node !== "object") return;
    visit(node as Node);
    Object.values(node as Node).forEach((v) => walk(v, visit));
  }

  async function jsonSchema() {
    return (await asSchema(evaluationLlmPartSchema as never).jsonSchema) as Node;
  }

  it("still requires dealBreakerHits and sends no default", async () => {
    const schema = await jsonSchema();
    expect(schema.required).toContain("dealBreakerHits");
    const defaults: Node[] = [];
    walk(schema, (n) => {
      if ("default" in n) defaults.push(n);
    });
    expect(defaults).toEqual([]);
  });

  it("asks for no minItems above 1", async () => {
    const minItems: number[] = [];
    walk(await jsonSchema(), (n) => {
      if (typeof n.minItems === "number") minItems.push(n.minItems);
    });
    expect(Math.max(0, ...minItems)).toBeLessThanOrEqual(1);
  });

  it("keeps optional properties within the provider's limit and closes every object", async () => {
    let optional = 0;
    const open: Node[] = [];
    walk(await jsonSchema(), (n) => {
      if (n.properties && typeof n.properties === "object") {
        const required = new Set((n.required as string[] | undefined) ?? []);
        optional += Object.keys(n.properties).filter((k) => !required.has(k)).length;
        if (n.additionalProperties !== false) open.push(n);
      }
    });
    expect(open).toEqual([]);
    expect(optional).toBeLessThanOrEqual(10);
  });
});

describe("evaluationArtifact", () => {
  it("is registered as version 1 with kind 'evaluation'", () => {
    expect(evaluationArtifact.kind).toBe("evaluation");
    expect(evaluationArtifact.version).toBe(EVALUATION_SCHEMA_VERSION);
    expect(EVALUATION_SCHEMA_VERSION).toBe(1);
  });

  it("builds a versioned evaluation artifact", () => {
    const artifact = evaluationArtifact.build(validSummary(), "Narration.");
    expect(artifact.kind).toBe("evaluation");
    expect(artifact.schemaVersion).toBe(1);
    expect(artifact.summary.score).toBe(82);
    expect(artifact.prose).toBe("Narration.");
  });
});
