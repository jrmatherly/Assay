import {
  MAX_TERM_LENGTH,
  MIN_TEXT_SKILL_LENGTH,
  jobSearchTerms,
  jobSkillKeys,
  jobSkillMatches,
  normalizeSkill,
  skillAliases,
  skillWords,
  textMentionsSkill,
  textTermsOf,
} from "./skill-terms";

const mentions = (description: string, skill: string, title = "") =>
  textMentionsSkill(new Set(jobSearchTerms({ title, description })), skill);

describe("skillWords", () => {
  it("splits on separators and keeps + and #", () => {
    expect(skillWords("Node.js, CI/CD and C++ / C# on .NET")).toEqual([
      "node",
      "js",
      "ci",
      "cd",
      "and",
      "c++",
      "c#",
      "on",
      "net",
    ]);
  });

  it("keeps non-Latin letters and composes decomposed accents", () => {
    expect(skillWords("Zarządzanie projektem")).toEqual(["zarządzanie", "projektem"]);
    expect(skillWords("résumé")).toEqual(["résumé"]);
  });

  it("keeps combining marks inside a word", () => {
    expect(skillWords("हिन्दी भाषा")).toEqual(["हिन्दी", "भाषा"]);
  });
});

describe("normalizeSkill", () => {
  it("keeps repeated words", () => {
    expect(normalizeSkill("Site-to-Site VPN")).toBe("site to site vpn");
  });
});

describe("skillAliases", () => {
  it("adds the text outside a bracket and a one-word bracketed alias", () => {
    expect(skillAliases("Generative AI (GenAI)")).toEqual(["Generative AI (GenAI)", "Generative AI", "GenAI"]);
  });

  it("does not take a bracketed list as an alias", () => {
    expect(skillAliases("Agent Frameworks (Microsoft, Anthropic, OpenAI, open source)")).toEqual([
      "Agent Frameworks (Microsoft, Anthropic, OpenAI, open source)",
      "Agent Frameworks",
    ]);
  });

  it("does not take a bracketed level as an alias", () => {
    expect(skillAliases("Python (Advanced)")).toEqual(["Python (Advanced)", "Python"]);
    expect(skillAliases("English (Fluent)")).toEqual(["English (Fluent)", "English"]);
  });

  it("drops aliases with no words", () => {
    expect(skillAliases("()")).toEqual([]);
  });
});

describe("textTermsOf", () => {
  it("uses the word for one word and adjacent pairs for more", () => {
    expect(textTermsOf("Kubernetes")).toEqual(["kubernetes"]);
    expect(textTermsOf("Vendor Risk Management")).toEqual(["vendor risk", "risk management"]);
  });

  it("refuses short letter-and-digit skills but not C# or C++", () => {
    expect(MIN_TEXT_SKILL_LENGTH).toBe(3);
    expect(textTermsOf("Go")).toBeNull();
    expect(textTermsOf("AI")).toBeNull();
    expect(textTermsOf("C#")).toEqual(["c#"]);
    expect(textTermsOf("C++")).toEqual(["c++"]);
  });
});

describe("jobSkillMatches", () => {
  it.each([
    ["Python", "python"],
    ["Node.js", "node-js"],
    ["CI/CD", "ci-cd"],
    [".NET", ".Net"],
  ])("matches %s to %s across case and separators", (user, job) => {
    expect(jobSkillMatches(user, job)).toBe(true);
  });

  it.each([
    ["Generative AI (GenAI)", "GenAI"],
    ["Model Context Protocol (MCP)", "mcp"],
  ])("matches %s to its alias %s", (user, job) => {
    expect(jobSkillMatches(user, job)).toBe(true);
  });

  it.each([
    ["Azure", "Microsoft Azure"],
    ["SQL", "MS SQL Server"],
  ])("matches %s inside the job skill %s", (user, job) => {
    expect(jobSkillMatches(user, job)).toBe(true);
  });

  it.each([
    ["Vendor Risk Management", "Management"],
    ["Linux Server Administration", "Linux"],
  ])("does not match %s to the broader %s", (user, job) => {
    expect(jobSkillMatches(user, job)).toBe(false);
  });

  it("keeps C apart from C++ and C#", () => {
    expect(jobSkillMatches("C", "C++")).toBe(false);
    expect(jobSkillMatches("C", "C#")).toBe(false);
    expect(jobSkillMatches("C", "c")).toBe(true);
  });

  it("matches a short skill only by its whole name", () => {
    expect(jobSkillMatches("Go", "Go")).toBe(true);
    expect(jobSkillMatches("Go", "Go Programming")).toBe(false);
    expect(jobSkillMatches("()", "--")).toBe(false);
  });
});

describe("textMentionsSkill", () => {
  it("finds a multi-word skill as a phrase", () => {
    expect(mentions("We use GitHub Actions and Kubernetes", "GitHub Actions")).toBe(true);
  });

  it("does not find a phrase from scattered words", () => {
    expect(mentions("Product management with a vendor focus and risk reviews", "Vendor Risk Management")).toBe(false);
  });

  it("ignores short skills in prose but finds C#", () => {
    expect(mentions("Go to market with AI", "Go")).toBe(false);
    expect(mentions("Go to market with AI", "AI")).toBe(false);
    expect(mentions("Strong C# skills", "C#")).toBe(true);
  });

  it("finds a skill in the title", () => {
    expect(mentions("", "Kubernetes", "Kubernetes Engineer")).toBe(true);
  });
});

describe("skill synonyms and compounds", () => {
  const listed = (user: string, job: string) => jobSkillMatches(user, job);
  const prose = (user: string, description: string) => mentions(description, user);

  it.each([
    ["PostgreSQL vs listed Postgres", listed, "PostgreSQL", "Postgres", true],
    ["Postgres vs listed PostgreSQL", listed, "Postgres", "PostgreSQL", true],
    ["PostgreSQL vs prose Postgres", prose, "PostgreSQL", "We run Postgres in production", true],
    ["Postgres vs prose PostgreSQL", prose, "Postgres", "We run PostgreSQL in production", true],
    ["Go vs listed Golang", listed, "Go", "Golang", true],
    ["Go vs prose Golang", prose, "Go", "Services written in Golang", true],
    ["React vs listed React Native", listed, "React", "React Native", false],
    ["React vs prose React Native", prose, "React", "Build apps in React Native", false],
    ["React Native vs listed React Native", listed, "React Native", "React Native", true],
    ["Snowflake vs listed Snowflake Schema", listed, "Snowflake", "Snowflake Schema", false],
    [".NET vs listed ASP.NET", listed, ".NET", "ASP.NET", true],
    [".NET vs prose ASP.NET Core", prose, ".NET", "Build ASP.NET Core APIs", true],
    ["ASP.NET vs listed .NET", listed, "ASP.NET", ".NET", false],
    [".NET vs prose net revenue", prose, ".NET", "Help us grow net revenue", false],
    ["REST vs prose 'the rest of the team'", prose, "REST", "Work with the rest of the team", false],
    ["Amazon EMR vs prose EMR (medical records)", prose, "Amazon EMR", "Chart patient visits in the EMR", false],
    ["Amazon EMR vs prose Amazon EMR", prose, "Amazon EMR", "Run Spark jobs on Amazon EMR", true],
    ["Amazon EMR vs listed EMR", listed, "Amazon EMR", "EMR", true],
    ["Retrieval-Augmented Generation vs prose RAG status", prose, "Retrieval-Augmented Generation", "Report RAG status weekly", false],
    ["Retrieval-Augmented Generation vs listed RAG", listed, "Retrieval-Augmented Generation", "RAG", true],
    ["Java vs listed JavaScript", listed, "Java", "JavaScript", false],
    ["C vs listed C#", listed, "C", "C#", false],
    ["C vs listed C++", listed, "C", "C++", false],
    ["Azure vs listed Microsoft Azure", listed, "Azure", "Microsoft Azure", true],
  ] as const)("%s", (_name, match, user, job, expected) => {
    expect(match(user, job)).toBe(expected);
  });

  it("never finds a text-unsafe alias in prose, but still matches it listed", () => {
    expect(textTermsOf("REST")).toBeNull();
    expect(textTermsOf("Word")).toBeNull();
    expect(jobSkillMatches("REST", "REST")).toBe(true);
  });

  it("appends a group's other members, then the one-way aliases", () => {
    expect(skillAliases("Postgres")).toEqual(["Postgres", "PostgreSQL"]);
    expect(skillAliases(".NET")).toEqual([".NET", "dotnet", "ASP.NET", ".NET Core", ".NET Framework"]);
    expect(skillAliases("ASP.NET")).toEqual(["ASP.NET"]);
    expect(skillAliases("constructor")).toEqual(["constructor"]);
  });
});

describe("jobSearchTerms", () => {
  it("strips HTML tags and entities from the description", () => {
    const terms = jobSearchTerms({ title: "", description: "<li>Kubernetes &amp; <b>Terraform</b></li>" });
    expect(terms).toEqual(expect.arrayContaining(["kubernetes", "terraform"]));
    expect(terms).not.toEqual(expect.arrayContaining(["li"]));
    expect(terms).not.toContain("b");
    expect(terms).not.toContain("amp");
  });

  it("lists distinct words first, then pairs, without pairing across fields", () => {
    expect(jobSearchTerms({ title: "Data Engineer", skills: ["Python", 3, "Data"], description: "Python data" })).toEqual([
      "data",
      "engineer",
      "python",
      "data engineer",
      "python data",
    ]);
  });

  it("ignores skills that are not an array", () => {
    expect(jobSearchTerms({ title: "Dev", skills: "python", description: null })).toEqual(["dev"]);
  });

  it("strips hex entities and survives a description full of unclosed brackets", () => {
    expect(jobSearchTerms({ title: "", description: "Rock &#x27;n&#x27; roll" })).not.toContain("#x27");
    const started = Date.now();
    jobSearchTerms({ title: "", description: "<".repeat(200_000) });
    expect(Date.now() - started).toBeLessThan(1_000);
  });

  // Postgres refuses a GIN entry over 2,712 bytes, which would fail the whole statement.
  it("drops words over the length a search term may have", () => {
    const long = "a".repeat(MAX_TERM_LENGTH + 1);
    const terms = jobSearchTerms({ title: "", skills: [long], description: `Kubernetes ${long} Terraform` });
    expect(terms).toEqual(["kubernetes", "terraform"]);
    expect(jobSkillKeys([long, "Python"])).toEqual(["python"]);
  });

  describe("a word heading a compound skill", () => {
    const terms = (job: { title?: string; skills?: string[]; description?: string }) =>
      jobSearchTerms({ title: job.title ?? "", skills: job.skills, description: job.description });

    it("is left out when it appears only as that compound", () => {
      const t = terms({ description: "Build apps in React Native" });
      expect(t).not.toContain("react");
      expect(t).toEqual(expect.arrayContaining(["native", "react native"]));
    });

    it("is kept when it also appears on its own in the same field", () => {
      expect(terms({ description: "React and React Native" })).toEqual(
        expect.arrayContaining(["react", "react native"]),
      );
    });

    it("is kept when it appears on its own in another field", () => {
      expect(terms({ title: "React Developer", description: "Some React Native" })).toEqual(
        expect.arrayContaining(["react", "react native"]),
      );
    });

    it("is left out of Snowflake Schema", () => {
      const t = terms({ skills: ["Snowflake Schema"], description: "Design a snowflake schema" });
      expect(t).not.toContain("snowflake");
      expect(t).toContain("snowflake schema");
    });

    it("is kept when the tail starts the next field", () => {
      const t = terms({ title: "Engineer React", description: "Native apps" });
      expect(t).toContain("react");
      expect(t).not.toContain("react native");
    });
  });

  it("reads only the first 20,000 characters of the description", () => {
    const terms = jobSearchTerms({ title: "", description: `${"x ".repeat(10_000)}kubernetes` });
    expect(terms).not.toContain("kubernetes");
  });
});

describe("jobSkillKeys", () => {
  it("normalises and dedupes string skills", () => {
    expect(jobSkillKeys(["Python", "python", "Node.js", 7, "--", null])).toEqual(["python", "node js"]);
    expect(jobSkillKeys(null)).toEqual([]);
  });
});
