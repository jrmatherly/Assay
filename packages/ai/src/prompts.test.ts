import {
  APPROVAL_GATED_TOOLS,
  APPROVAL_PROMPT_NOTE,
  DEAL_BREAKERS_PROMPT_NOTE,
  getOrchestratorPrompt,
  getPrompt,
  GROUNDING_PROMPT_NOTE,
  withGroundingRule,
} from "./prompts";
import { UNTRUSTED_CONTENT_RULE } from "./policy/untrusted";
import { PAYMENTS_OFF_PROMPT_NOTE } from "./payments";
import * as chatTools from "./tools";

const PAYMENTS_FLAG = "NEXT_PUBLIC_HUST_PAYMENTS_ENABLED";

beforeEach(() => {
  // Ensure Langfuse is not configured (uses fallback)
  delete process.env.LANGFUSE_PUBLIC_KEY;
  delete process.env.LANGFUSE_SECRET_KEY;
  delete process.env.LANGFUSE_PROMPTS_ENABLED;
});

describe("getOrchestratorPrompt", () => {
  it("should return a fallback prompt when Langfuse is not configured", async () => {
    const result = await getOrchestratorPrompt();

    expect(result.text).toBeDefined();
    expect(typeof result.text).toBe("string");
    expect(result.text.length).toBeGreaterThan(100);
    expect(result.langfusePrompt).toBeUndefined();
  });

  it("should contain key sections in the default prompt", async () => {
    const result = await getOrchestratorPrompt();

    // Check for essential prompt sections
    expect(result.text).toContain("Assay AI");
    expect(result.text).toContain("searchJobs");
    expect(result.text).toContain("Onboarding Flow");
    expect(result.text).toContain("Behavior Guidelines");
    expect(result.text).toContain("Cover Letters");
    expect(result.text).toContain("Job Applications");
    expect(result.text).toContain("Job Alerts");
    expect(result.text).toContain("Interview Prep");
  });

  it("should mention all tools in the default prompt", async () => {
    const result = await getOrchestratorPrompt();

    const tools = [
      "searchJobs",
      "updateFilters",
      "favoriteJob",
      "getJobDetails",
      "getUserProfile",
      "savePreferences",
      "generateCoverLetter",
      "createAlert",
      "applyJob",
      "interviewPrep",
      "submitAnswers",
    ];

    for (const tool of tools) {
      expect(result.text).toContain(tool);
    }
  });
});

// T-3015: when platform credits ran out, the free fallback model skipped searchJobs and listed
// 50 made-up roles with companies and salary ranges as if a search had run.
describe("the grounding rule (never invent results)", () => {
  async function withPaymentsFlag<T>(
    value: string | undefined,
    fn: () => Promise<T>,
  ): Promise<T> {
    const previous = process.env[PAYMENTS_FLAG];
    if (value === undefined) delete process.env[PAYMENTS_FLAG];
    else process.env[PAYMENTS_FLAG] = value;
    try {
      return await fn();
    } finally {
      if (previous === undefined) delete process.env[PAYMENTS_FLAG];
      else process.env[PAYMENTS_FLAG] = previous;
    }
  }

  describe("withGroundingRule", () => {
    it("appends the rule after the prompt and keeps the prompt unchanged", () => {
      const prompt = "You are a job search assistant.";
      const text = withGroundingRule(prompt);

      expect(text.startsWith(`${prompt}\n\n`)).toBe(true);
      expect(text.endsWith(GROUNDING_PROMPT_NOTE)).toBe(true);
    });

    it("forbids naming jobs, companies, salaries or counts no tool returned", () => {
      expect(GROUNDING_PROMPT_NOTE).toMatch(
        /never name a job, company, salary or result count that did not come from a tool result in this conversation/i,
      );
    });

    it("forbids claiming a search ran unless searchJobs was called", () => {
      expect(GROUNDING_PROMPT_NOTE).toMatch(
        /never say a search ran.*unless you called searchJobs/i,
      );
    });

    it("tells the model to say so when it cannot call a tool", () => {
      expect(GROUNDING_PROMPT_NOTE).toMatch(
        /if you cannot call a tool.*say so/i,
      );
    });

    it("does not force a tool call on normal chat", () => {
      expect(GROUNDING_PROMPT_NOTE).toMatch(/needs no tool call/i);
      expect(GROUNDING_PROMPT_NOTE).not.toMatch(
        /always call a tool|every (turn|answer|reply) must call/i,
      );
    });

    it("adds the rule once, even to a prompt that already carries it", () => {
      const once = withGroundingRule("prompt");
      expect(withGroundingRule(once)).toBe(once);
    });
  });

  it.each([
    ["off", undefined],
    ["on", "true"],
  ])(
    "is in the default orchestrator prompt with payments %s",
    async (_label, flag) => {
      const { text } = await withPaymentsFlag(flag, () =>
        getOrchestratorPrompt(),
      );
      // Last, so it follows every section a stored prompt may add.
      expect(text.endsWith(GROUNDING_PROMPT_NOTE)).toBe(true);
    },
  );

  it("keeps the payments note when payments are off", async () => {
    const { text } = await withPaymentsFlag(undefined, () =>
      getOrchestratorPrompt(),
    );
    expect(text).toContain(PAYMENTS_OFF_PROMPT_NOTE);
    expect(text).toContain(GROUNDING_PROMPT_NOTE);
  });

  it("tells the model once how to treat untrusted text", async () => {
    const { text } = await getOrchestratorPrompt();
    expect(text.split(UNTRUSTED_CONTENT_RULE)).toHaveLength(2);
  });

  it("tells the model every feature, job alerts included, is available while payments are off", async () => {
    const { text } = await withPaymentsFlag(undefined, () =>
      getOrchestratorPrompt(),
    );
    expect(text).toContain(
      "Every feature, job alerts included, is available to every signed-in user without a subscription",
    );
  });

  it("is one of the Behavior Guidelines of the default prompt", async () => {
    const { text } = await getOrchestratorPrompt();
    const start = text.indexOf("## Behavior Guidelines");
    expect(start).toBeGreaterThan(-1);
    const end = text.indexOf("\n## ", start + 1);
    const guidelines = text.slice(start, end);

    expect(guidelines).toMatch(/never invent results/i);
    expect(guidelines).toMatch(
      /only name jobs, companies, salaries and result counts that a tool returned/i,
    );
    expect(guidelines).toMatch(
      /never say a search ran unless you called searchJobs/i,
    );
    expect(guidelines).toMatch(/if you cannot call a tool, say so/i);
  });

  describe("with a prompt stored in Langfuse", () => {
    // The production prompt comes from the prompt store, not DEFAULT_ORCHESTRATOR_PROMPT, so the
    // rule must be added in code. A fresh module copy per test keeps the cached client out of
    // the fallback tests above.
    const STORED_PROMPT =
      "You are the stored orchestrator prompt. Always call searchJobs.";

    function loadPromptsWithLangfuse(
      get: () => Promise<unknown>,
    ): typeof import("./prompts") {
      let mod: typeof import("./prompts") | undefined;
      jest.isolateModules(() => {
        jest.doMock("@langfuse/client", () => ({
          LangfuseClient: class {
            prompt = { get };
          },
        }));
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        mod = require("./prompts");
      });
      jest.dontMock("@langfuse/client");
      return mod!;
    }

    beforeEach(() => {
      process.env.LANGFUSE_PUBLIC_KEY = "pk-test";
      process.env.LANGFUSE_SECRET_KEY = "sk-test";
      process.env.LANGFUSE_PROMPTS_ENABLED = "true";
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    it("serves the default without a request when LANGFUSE_PROMPTS_ENABLED is unset", async () => {
      delete process.env.LANGFUSE_PROMPTS_ENABLED;
      const get = jest.fn(async () => ({ compile: () => STORED_PROMPT, toJSON: () => "{}" }));
      const prompts = loadPromptsWithLangfuse(get);

      const { text, langfusePrompt } = await prompts.getOrchestratorPrompt();

      expect(get).not.toHaveBeenCalled();
      expect(langfusePrompt).toBeUndefined();
      expect(text).toContain("Onboarding Flow");
      expect(text.endsWith(prompts.GROUNDING_PROMPT_NOTE)).toBe(true);
    });

    it("getPrompt serves the fallback without a request when LANGFUSE_PROMPTS_ENABLED is unset", async () => {
      delete process.env.LANGFUSE_PROMPTS_ENABLED;
      const get = jest.fn(async () => ({ compile: () => STORED_PROMPT, toJSON: () => "{}" }));
      const prompts = loadPromptsWithLangfuse(get);

      const { text } = await prompts.getPrompt("some-prompt", "fallback text");

      expect(get).not.toHaveBeenCalled();
      expect(text).toBe("fallback text");
    });

    it("remembers a failed fetch for 5 minutes, then fetches again", async () => {
      jest.useFakeTimers().setSystemTime(new Date("2026-12-08T12:00:00Z"));
      const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
      try {
        const get = jest.fn(async () => {
          throw new Error("langfuse down");
        });
        const prompts = loadPromptsWithLangfuse(get);

        await prompts.getOrchestratorPrompt();
        jest.setSystemTime(new Date("2026-12-08T12:04:59Z"));
        const { text } = await prompts.getOrchestratorPrompt();

        expect(get).toHaveBeenCalledTimes(1);
        expect(warn).toHaveBeenCalledTimes(1);
        expect(text.endsWith(prompts.GROUNDING_PROMPT_NOTE)).toBe(true);

        jest.setSystemTime(new Date("2026-12-08T12:05:01Z"));
        await prompts.getOrchestratorPrompt();

        expect(get).toHaveBeenCalledTimes(2);
      } finally {
        warn.mockRestore();
      }
    });

    it("adds the rule to the stored prompt", async () => {
      const prompts = loadPromptsWithLangfuse(async () => ({
        compile: () => STORED_PROMPT,
        toJSON: () => '{"name":"orchestrator-system"}',
      }));

      const { text, langfusePrompt } = await withPaymentsFlag("true", () =>
        prompts.getOrchestratorPrompt(),
      );

      expect(langfusePrompt).toBe('{"name":"orchestrator-system"}');
      expect(text).toBe(
        `${STORED_PROMPT}\n\n${UNTRUSTED_CONTENT_RULE}\n\n${prompts.APPROVAL_PROMPT_NOTE}\n\n${prompts.DEAL_BREAKERS_PROMPT_NOTE}\n\n${prompts.GROUNDING_PROMPT_NOTE}`,
      );
    });

    it("adds the rule when the stored prompt cannot be fetched", async () => {
      const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
      try {
        const prompts = loadPromptsWithLangfuse(async () => {
          throw new Error("langfuse down");
        });

        const { text } = await prompts.getOrchestratorPrompt();

        expect(text.endsWith(prompts.GROUNDING_PROMPT_NOTE)).toBe(true);
      } finally {
        warn.mockRestore();
      }
    });
  });
});

describe("the deal-breakers note", () => {
  it("is in the default orchestrator prompt once, before the grounding rule", async () => {
    const { text } = await getOrchestratorPrompt();
    expect(text.split(DEAL_BREAKERS_PROMPT_NOTE)).toHaveLength(2);
    expect(text.indexOf(DEAL_BREAKERS_PROMPT_NOTE)).toBeLessThan(text.indexOf(GROUNDING_PROMPT_NOTE));
    expect(text.endsWith(GROUNDING_PROMPT_NOTE)).toBe(true);
  });

  it("asks for each hit's deal-breaker, its quote and the score without it", () => {
    expect(DEAL_BREAKERS_PROMPT_NOTE).toMatch(/name each deal-breaker/i);
    expect(DEAL_BREAKERS_PROMPT_NOTE).toMatch(/quote/i);
    expect(DEAL_BREAKERS_PROMPT_NOTE).toMatch(/scoreBeforeCap/);
  });

  it("asks the model to apply a matching searchJobs filter, say which, and never drop results silently", () => {
    expect(DEAL_BREAKERS_PROMPT_NOTE).toMatch(/searchJobs filter/i);
    expect(DEAL_BREAKERS_PROMPT_NOTE).toMatch(/say which filter you applied/i);
    expect(DEAL_BREAKERS_PROMPT_NOTE).toMatch(/never leave results out silently/i);
  });

  // "No on-site work" used to map only onto isRemote, which drops hybrid jobs the user may accept.
  it("maps no on-site work onto workModes remote and hybrid, and says unstated postings are left out", () => {
    expect(DEAL_BREAKERS_PROMPT_NOTE).toContain('workModes: ["remote", "hybrid"]');
    expect(DEAL_BREAKERS_PROMPT_NOTE).toMatch(/remote only[^.]*isRemote/i);
    expect(DEAL_BREAKERS_PROMPT_NOTE).toMatch(/postings that don't state a work mode/i);
  });
});

describe("getPrompt", () => {
  it("should return fallback when Langfuse is not configured", async () => {
    const fallback = "This is a fallback prompt";
    const result = await getPrompt("test-prompt", fallback);

    expect(result.text).toBe(fallback);
    expect(result.langfusePrompt).toBeUndefined();
  });

  it("should return the exact fallback text", async () => {
    const fallback = "Hello {{name}}, welcome!";
    const result = await getPrompt("greeting", fallback);

    expect(result.text).toBe(fallback);
  });

  it("should handle empty fallback", async () => {
    const result = await getPrompt("empty", "");
    expect(result.text).toBe("");
  });

  it("should handle multiline fallback", async () => {
    const fallback = `Line 1
Line 2
Line 3`;
    const result = await getPrompt("multiline", fallback);
    expect(result.text).toBe(fallback);
    expect(result.text.split("\n")).toHaveLength(3);
  });
});

describe("the approval note", () => {
  it("names exactly the chat tools that set needsApproval", () => {
    const gated = Object.entries(chatTools)
      .filter(([, value]) => (value as { needsApproval?: unknown }).needsApproval === true)
      .map(([name]) => name.replace(/Tool$/, ""))
      .sort();
    expect(gated).toEqual([...APPROVAL_GATED_TOOLS].sort());
  });

  it("is in the default prompt once, and the default prompt no longer asks to confirm in text", async () => {
    const { text } = await getOrchestratorPrompt();
    expect(text.split(APPROVAL_PROMPT_NOTE)).toHaveLength(2);
    expect(text).not.toMatch(/ALWAYS confirm/i);
    expect(text).not.toMatch(/Wait for their confirmation before calling applyJob/);
  });

  it("the gated tools' own descriptions no longer ask for approval in words", () => {
    for (const name of APPROVAL_GATED_TOOLS) {
      const tool = (chatTools as Record<string, { description?: string }>)[`${name}Tool`]!;
      expect(tool.description).not.toMatch(/REQUIRES USER APPROVAL|confirm with the user/i);
    }
  });

  it("tells the model to call directly, overrides a stored confirm step, and not to retry a denial", () => {
    expect(APPROVAL_PROMPT_NOTE).toMatch(/call the tool directly/);
    expect(APPROVAL_PROMPT_NOTE).toMatch(/replaces any instruction elsewhere in this prompt to confirm/);
    expect(APPROVAL_PROMPT_NOTE).toMatch(/Only the user's own message counts as asking/);
    expect(APPROVAL_PROMPT_NOTE).toMatch(/do not call that tool again for the same request unless the user asks again/);
  });
});

describe("onboarding skills", () => {
  // Skills a user has (profileSkills) are claimed in evaluations and drafts; skills they want to use
  // (targetSkills) only rank jobs. Asking only for the second left chat-onboarded users with no CV
  // claiming no skills at all.
  it("asks for the skills the user has and the skills they want to use, saved apart", async () => {
    const { text } = await getOrchestratorPrompt();
    expect(text).toMatch(/skills they have.*profileSkills/i);
    expect(text).toMatch(/skills they want to use.*targetSkills/i);
  });

  it("asks for the job titles the user is aiming for, saved as target roles", async () => {
    const { text } = await getOrchestratorPrompt();
    expect(text).toMatch(/job titles they're aiming for.*preferences\.targetRoles/i);
  });

  // The model copied the bullets' spellings ("1-2 weeks"), which savePreferences' timeline enum
  // refuses, and saved one role level where the field holds several.
  it("names the values savePreferences stores for levels, timeline and deal-breakers", async () => {
    const { text } = await getOrchestratorPrompt();
    expect(text).toContain(
      "Role levels (one or more of: junior, mid, senior, lead, manager, executive)",
    );
    expect(text).toContain("Timeline (immediately, 1-2-weeks, 1-month, just-exploring)");
    expect(text).toContain(
      "Any deal-breakers (things to avoid; save in preferences.dealBreakers)",
    );
  });
});
