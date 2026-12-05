import { MAX_PROFILE_SKILLS } from "@ever-hust/utils";
import { resumeBuilderTool } from "../resume-builder";

const mockRows: unknown[][] = [];

jest.mock("@ever-hust/db", () => {
  const query = () => {
    const q: Record<string, unknown> = {};
    q.from = () => q;
    q.where = () => q;
    q.limit = () => Promise.resolve(mockRows.shift() ?? []);
    return q;
  };
  return {
    db: { select: () => query() },
    jobs: { id: {} },
    users: { id: {} },
  };
});

describe("resumeBuilderTool skills from the profile and CV", () => {
  it("collapses case variants before the cap, so a CV-only skill still fits", async () => {
    const profile = Array.from({ length: MAX_PROFILE_SKILLS - 1 }, (_, i) => `Skill ${i}`);
    profile[0] = "React";
    mockRows.length = 0;
    mockRows.push([
      {
        skills: profile,
        headline: null,
        cvParsedData: { summary: "Engineer.", experience: [{ title: "Dev", company: "Acme" }], skills: ["react", "Rust"] },
      },
    ]);

    const r = (await resumeBuilderTool.execute!(
      { targetJobTitle: "Engineer", userId: "u1" } as never,
      {} as never,
    )) as { sections: { skillsToList: string[] } };

    expect(r.sections.skillsToList).toHaveLength(MAX_PROFILE_SKILLS);
    expect(r.sections.skillsToList[0]).toBe("React");
    expect(r.sections.skillsToList).not.toContain("react");
    expect(r.sections.skillsToList).toContain("Rust");
  });
});
