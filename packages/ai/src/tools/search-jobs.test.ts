/** The SQL searchJobs builds for its work-mode filters. */
import { PgDialect } from "drizzle-orm/pg-core";
import type { SQL } from "drizzle-orm";

const mockWheres: (SQL | undefined)[] = [];
let mockRows: unknown[] = [];

jest.mock("@ever-hust/db", () => {
  const schema = jest.requireActual("@ever-hust/db/schema");
  const chain = () => {
    const q: Record<string, unknown> = {};
    for (const m of ["orderBy", "limit", "offset"]) q[m] = () => q;
    q.where = (w: SQL | undefined) => {
      mockWheres.push(w);
      return q;
    };
    q.then = (resolve: (v: unknown) => unknown) => Promise.resolve(mockRows).then(resolve);
    return q;
  };
  return {
    ...schema,
    ...jest.requireActual("@ever-hust/db/skill-sql"),
    escapeIlike: (s: string) => s,
    db: { select: () => ({ from: chain }) },
  };
});

import { searchJobsTool } from "./search-jobs";
import { runTool } from "./__tests__/run-tool";
import { zodInput } from "./__tests__/zod-input";

async function whereFor(input: { workModes?: ("remote" | "hybrid")[]; isRemote?: boolean; skills?: string[] }) {
  mockWheres.length = 0;
  await runTool(searchJobsTool, { limit: 25, offset: 0, ...input });
  return new PgDialect().sqlToQuery(mockWheres[0]!);
}

describe("searchJobs work-mode filters", () => {
  it("filters workModes on the work mode, reading is_remote for a row the backfill has not reached", async () => {
    const { sql, params } = await whereFor({ workModes: ["remote", "hybrid"] });
    expect(sql).toContain(
      `coalesce("jobs"."work_mode", case when "jobs"."is_remote" then 'remote' else 'unknown' end) in ($1, $2)`,
    );
    expect(params).toEqual(["remote", "hybrid"]);
  });

  it("lets workModes win over isRemote", async () => {
    const { sql } = await whereFor({ workModes: ["remote", "hybrid"], isRemote: true });
    expect(sql).not.toContain('"jobs"."is_remote" = ');
  });

  it("keeps isRemote on is_remote", async () => {
    const { sql, params } = await whereFor({ isRemote: true });
    expect(sql).toContain('"jobs"."is_remote" = $1');
    expect(params).toEqual([true]);
  });
});

describe("searchJobs skills", () => {
  it("finds a skill the job lists or its text mentions, across case and separators", async () => {
    const { sql, params } = await whereFor({ skills: ["Node.js", "Vendor Risk Management"] });
    expect(sql).toContain('"job_search_terms"."terms" @>');
    expect(params).toEqual([
      ["node js", "node", "nodejs", "vendor risk management"],
      ["node js"],
      ["nodejs"],
      ["vendor risk", "risk management"],
      ["Node.js", "Node", "NodeJS", "Vendor Risk Management"],
    ]);
    expect(sql).not.toContain('"jobs"."skills"::jsonb @>');
    // Jobs without a side row are found first, and only those that list skills are checked:
    // with half the side rows missing, checking all 48,000 took 44-51 ms against 31-33.
    expect(sql).toMatch(/from missing join "jobs" j on j\.id = missing\.id\s+where jsonb_array_length\(/);
  });

  it("matches a skill under three letters only where the job lists it", async () => {
    const { sql, params } = await whereFor({ skills: ["R"] });
    expect(sql).not.toContain('"job_search_terms"."terms"');
    expect(params).toEqual([["r"], ["R"]]);
  });

  // One probe however many aliases: a probe per skill once pushed searchJobs over the JIT threshold.
  it("looks up every alias key of every skill in one skill_keys probe", async () => {
    const { sql, params } = await whereFor({ skills: ["Postgres", "Go"] });
    expect(sql.match(/"job_search_terms"."skill_keys"/g)).toHaveLength(1);
    expect(sql).toContain('"job_search_terms"."skill_keys" && $1::text[]');
    expect(params[0]).toEqual(["postgres", "postgresql", "go", "golang"]);
    expect(params).toEqual(expect.arrayContaining([["postgresql"], ["golang"], ["Postgres", "PostgreSQL", "Go", "Golang"]]));
  });

  it("also matches a skill's bracketed alias in the text", async () => {
    const { params } = await whereFor({ skills: ["Generative AI (GenAI)"] });
    expect(params).toEqual(expect.arrayContaining([["generative ai"], ["genai"]]));
  });

  it("ignores a skill with no letters or digits", async () => {
    const { sql } = await whereFor({ skills: ["--", "Python"] });
    expect(sql.match(/"job_search_terms"."skill_keys" &&/g)).toHaveLength(1);
    expect(mockWheres[0]).toBeDefined();
  });

  it("tells the model to search short skills by keyword", () => {
    const schema = zodInput(searchJobsTool) as unknown as { shape: { skills: { description?: string } } };
    const description = schema.shape.skills.description;
    expect(description).toContain("A skill under 3 letters with no longer synonym (R, C) matches only listed skills");
    expect(description).toContain("list or mention");
    expect(description).toContain("keywords");
  });
});

describe("searchJobs description excerpt", () => {
  const row = (description: string | null) => ({ id: 1, title: "Engineer", workMode: null, isRemote: false, description });
  const excerptOf = async (description: string | null) => {
    mockRows = [row(description)];
    try {
      return (await runTool(searchJobsTool, { limit: 25, offset: 0 })).jobs[0]!.description;
    } finally {
      mockRows = [];
    }
  };

  it("never ends an excerpt inside a link", async () => {
    const d = (await excerptOf("x".repeat(280) + " see [Acme](https://acme.test/about) and more " + "y".repeat(100)))!;
    expect(d.endsWith("...")).toBe(true);
    expect(d.slice(0, -3)).not.toMatch(/\[[^\]]*$|\]\([^)]*$/);
  });

  it("keeps a long description's excerpt at 300 characters or more, so the card doesn't call it thin", async () => {
    for (const start of [240, 280, 296]) {
      const d = (await excerptOf("x".repeat(start) + "[Acme](https://acme.test/about) " + "y".repeat(200)))!;
      expect(d.length).toBeGreaterThanOrEqual(300);
      expect(d).toContain("[Acme](https://acme.test/about)");
    }
  });

  it("keeps a bracket that opens no link", async () => {
    const d = (await excerptOf("x".repeat(250) + " Range [USD 100k to 150k, depends on experience and location, " + "y".repeat(100)))!;
    expect(d).toBe(("x".repeat(250) + " Range [USD 100k to 150k, depends on experience and location, " + "y".repeat(100)).slice(0, 300) + "...");
  });

  const halfLink = /\[(?:\\.|[^\]\\])*$|\]\((?:\\.|[^)\\])*$/;

  it("keeps a link whose text has escaped brackets whole", async () => {
    const d = (await excerptOf("x".repeat(285) + " [Acme \\[EU\\]](https://acme.test/about) " + "y".repeat(100)))!;
    expect(d).toContain("[Acme \\[EU\\]](https://acme.test/about)");
    expect(d.slice(0, -3)).not.toMatch(halfLink);
    expect(d.length).toBeGreaterThanOrEqual(300);
  });

  it("never leaves half of a link whose text has escaped brackets", async () => {
    const d = (await excerptOf("x".repeat(275) + " [Acme \\[EU\\]](https://acme.test/about/team) " + "y".repeat(100)))!;
    expect(d.slice(0, -3)).not.toMatch(halfLink);
    expect(d.length).toBeGreaterThanOrEqual(300);
  });

  it("keeps only the text of a link that closes far past the cut, and fills back to 300", async () => {
    const d = (await excerptOf("x".repeat(280) + " [Acme Corp](https://acme.test/" + "p".repeat(250) + ") " + "y".repeat(100)))!;
    expect(d).toContain("Acme Corp y");
    expect(d).not.toContain("](");
    expect(d.length).toBeGreaterThanOrEqual(300);
  });

  it("unwraps a link with a long URL well before the cut", async () => {
    const d = (await excerptOf("x".repeat(100) + " [Acme](https://acme.test/" + "p".repeat(400) + ") " + "y".repeat(300)))!;
    expect(d).not.toContain("](");
    expect(d.length).toBeGreaterThanOrEqual(300);
  });

  it("drops a link that never closes", async () => {
    const d = (await excerptOf("x".repeat(280) + " [Acme](https://acme.test/" + "p".repeat(900)))!;
    expect(d.slice(0, -3)).not.toMatch(halfLink);
    expect(d).not.toContain("](");
  });

  it("keeps a linked image whole", async () => {
    const d = (await excerptOf("x".repeat(290) + " [![logo](https://x.test/l.png)](https://acme.test) " + "y".repeat(100)))!;
    expect(d).toContain("[![logo](https://x.test/l.png)](https://acme.test)");
    const tail = "[![logo](https://x.test/l.png)](https://acme.test/[a](b)";
    const description = "x".repeat(100) + tail + "y".repeat(300);
    expect(await excerptOf(description)).toBe(description.slice(0, 300) + "...");
    const long = (await excerptOf("x".repeat(100) + "[![logo](https://x.test/l.png)](https://acme.test/" + "p".repeat(500) + ") " + "y".repeat(300)))!;
    expect(long.slice(0, -3)).not.toMatch(halfLink);
    expect(long).toContain("logo y");
    expect(long).not.toContain("![");
    expect(long.length).toBeGreaterThanOrEqual(300);
  });

  it("stays fast on many brackets", async () => {
    for (const description of ["[!".repeat(100000), "[".repeat(200000), "[a](".repeat(50000)]) {
      // Best of 3, so a garbage-collection pause in the full run doesn't fail it; an unbounded scan takes seconds.
      let best = Infinity;
      for (let run = 0; run < 3; run++) {
        const start = performance.now();
        await excerptOf(description);
        best = Math.min(best, performance.now() - start);
      }
      expect(best).toBeLessThan(50);
    }
  });

  it("never starts a link at an escaped bracket", async () => {
    const description = "x".repeat(40) + " \\[Remote\\] " + "y".repeat(900) + " Apply at [Acme](https://acme.test/jobs) " + "z".repeat(400);
    const d = (await excerptOf(description))!;
    expect(d).toBe(description.slice(0, 300) + "...");
    expect(d).not.toContain("[Acme");
  });

  it("never runs a link from a stray bracket to a later link", async () => {
    const description = "x".repeat(40) + " stray [ bracket " + "y".repeat(900) + " Apply at [Acme](https://acme.test/jobs) " + "z".repeat(400);
    const d = (await excerptOf(description))!;
    expect(d).toBe(description.slice(0, 300) + "...");
    expect(d).not.toContain("[Acme");
  });

  it("never exceeds 500 characters plus the ellipsis", async () => {
    // Deterministic PRNG (mulberry32), so a failure reproduces.
    let seed = 1;
    const random = () => {
      seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const pieces = [
      "[", "\\[", "]", "\\]", "(", ")", "!", "\\", " ", "](", "y".repeat(50), "y".repeat(300),
      "[Acme](https://acme.test/a)", "![logo](https://x.test/l.png)", "[![logo](https://x.test/l.png)](https://acme.test)",
      "[Acme](https://acme.test/" + "p".repeat(400) + ")", "[" + "w".repeat(600) + "](u)", "[a \\[EU\\]](b)",
      "[![" + "w".repeat(600) + "](i)](h)", "[![logo](i)](https://acme.test/" + "p".repeat(600) + ")",
    ];
    for (let i = 0; i < 400; i++) {
      let description = "x".repeat(Math.floor(random() * 320));
      while (description.length < 1500) description += pieces[Math.floor(random() * pieces.length)];
      const d = (await excerptOf(description))!;
      if (d.length > 503 || !d.endsWith("...")) throw new Error(`excerpt of ${d.length} for ${JSON.stringify(description)}`);
    }
  });

  it("keeps a description with no link at the cut as before", async () => {
    expect(await excerptOf("z".repeat(400))).toBe("z".repeat(300) + "...");
    expect(await excerptOf("**Remote** role")).toBe("**Remote** role");
    expect(await excerptOf(null)).toBeNull();
  });
});
