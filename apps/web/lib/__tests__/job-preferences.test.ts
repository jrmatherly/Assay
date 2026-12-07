/**
 * The Profile page's job preferences editor: a draft built from the stored preferences, checked,
 * and turned into a PATCH /api/user/settings body that carries only what changed, with null for a
 * cleared field (the route deletes it).
 */
import {
  applyPreferencesPatch,
  buildPreferencesPatch,
  commitPending,
  choiceOptions,
  JOB_TYPE_CHOICES,
  planSave,
  toDraft,
  validateDraft,
} from "../job-preferences";

describe("toDraft", () => {
  // The chat and the settings PATCH can store one twice; the editor keys items by value.
  it("drops a duplicate, ignoring case, and keeps the first spelling", () => {
    expect(toDraft({ dealBreakers: ["No travel", "no travel"] }).dealBreakers).toEqual(["No travel"]);
  });

  it("reads a role level stored as text as a one-item list", () => {
    expect(toDraft({ roleLevel: "senior" as unknown as string[] }).roleLevel).toEqual(["senior"]);
  });

  it("starts empty with nothing saved", () => {
    expect(toDraft({})).toEqual({
      jobTypes: [],
      roleLevel: [],
      companySizes: [],
      remotePreference: "",
      timeline: "",
      salaryMin: "",
      salaryMax: "",
      salaryCurrency: "",
      locations: [],
      industries: [],
      targetSkills: [],
      dealBreakers: [],
      targetRoles: [],
    });
  });
});

describe("buildPreferencesPatch", () => {
  const saved = {
    jobTypes: ["full-time"],
    roleLevel: "senior" as unknown as string[],
    salaryMin: 100000,
    dealBreakers: ["No travel"],
  };

  it("sends nothing when nothing changed, even for values stored in an old shape", () => {
    expect(buildPreferencesPatch(saved, toDraft(saved))).toEqual({});
  });

  it("sends null for a cleared list or number", () => {
    const draft = { ...toDraft(saved), dealBreakers: [], salaryMin: "" };
    expect(buildPreferencesPatch(saved, draft)).toEqual({ dealBreakers: null, salaryMin: null });
  });

  it("sends a changed value in the stored shape, keeping a value outside the choices", () => {
    const draft = { ...toDraft(saved), jobTypes: ["full-time", "contract"], salaryMax: "150000", remotePreference: "remote" };
    expect(buildPreferencesPatch(saved, draft)).toEqual({
      jobTypes: ["full-time", "contract"],
      salaryMax: 150000,
      remotePreference: "remote",
    });
  });

  it("does not send null for a field that was never saved", () => {
    expect(buildPreferencesPatch({}, toDraft({}))).toEqual({});
  });

  it("uppercases and trims the currency", () => {
    expect(buildPreferencesPatch({}, { ...toDraft({}), salaryCurrency: " eur " })).toEqual({ salaryCurrency: "EUR" });
  });
});

describe("validateDraft", () => {
  it("refuses a minimum salary above the maximum", () => {
    expect(validateDraft({ ...toDraft({}), salaryMin: "200000", salaryMax: "100000" })).toBe(
      "Minimum salary is above maximum.",
    );
  });

  it("refuses a salary that is not a whole number from 0 to 10,000,000", () => {
    for (const bad of ["-1", "12.5", "abc", "10000001"]) {
      expect(validateDraft({ ...toDraft({}), salaryMin: bad })).toBe(
        "Salary must be a whole number from 0 to 10,000,000.",
      );
    }
  });

  it("accepts an empty or valid draft", () => {
    expect(validateDraft(toDraft({}))).toBeNull();
    expect(validateDraft({ ...toDraft({}), salaryMin: "90000", salaryMax: "120000" })).toBeNull();
  });
});

describe("choiceOptions", () => {
  it("lists a stored value outside the choices once", () => {
    const extras = choiceOptions(JOB_TYPE_CHOICES, ["x", "x"]).filter((c) => c.value === "x");
    expect(extras).toHaveLength(1);
  });

  it("lists the fixed choices, then a stored value outside them so it can be seen and removed", () => {
    expect(choiceOptions(JOB_TYPE_CHOICES, ["full-time", "contract"]).map((o) => o.value)).toEqual([
      "fulltime",
      "parttime",
      "contract",
      "internship",
      "full-time",
    ]);
  });
});

describe("applyPreferencesPatch", () => {
  it("sets the sent values and deletes the nulled ones", () => {
    expect(applyPreferencesPatch({ salaryMin: 1, dealBreakers: ["x"] }, { dealBreakers: null, timeline: "1-month" })).toEqual({
      salaryMin: 1,
      timeline: "1-month",
    });
  });
});

describe("commitPending", () => {
  it("adds text typed in a list field but not added yet, so Save keeps it", () => {
    const draft = { ...toDraft({ dealBreakers: ["No travel"] }) };
    expect(commitPending(draft, { dealBreakers: "  No nights ", locations: "" }).dealBreakers).toEqual(["No travel", "No nights"]);
  });

  it("skips a duplicate and a full list", () => {
    const full = { ...toDraft({}), dealBreakers: Array.from({ length: 10 }, (_, i) => `b${i}`) };
    expect(commitPending(full, { dealBreakers: "b11" }).dealBreakers).toHaveLength(10);
    expect(commitPending(toDraft({ industries: ["Fintech"] }), { industries: "fintech" }).industries).toEqual(["Fintech"]);
  });
});

describe("planSave", () => {
  const saved = { salaryMin: 100000, dealBreakers: ["No travel"] };

  it("refuses a minimum above the maximum, keeping text typed but not added", () => {
    const draft = { ...toDraft(saved), salaryMax: "50000" };
    const plan = planSave(saved, draft, { dealBreakers: "No relocation" });
    expect(plan).toEqual({
      kind: "invalid",
      draft: { ...draft, dealBreakers: ["No travel", "No relocation"] },
      message: "Minimum salary is above maximum.",
    });
  });

  it("sends nothing for an untouched draft", () => {
    expect(planSave(saved, toDraft(saved), {})).toEqual({ kind: "unchanged", draft: toDraft(saved) });
  });

  it("sends the changed keys", () => {
    const draft = { ...toDraft(saved), timeline: "1-month" };
    expect(planSave(saved, draft, {})).toEqual({ kind: "save", draft, patch: { timeline: "1-month" } });
  });
});

describe("target roles", () => {
  it("loads, changes and clears them like the other lists", () => {
    const saved = { targetRoles: ["Platform Engineer"] };
    expect(toDraft(saved).targetRoles).toEqual(["Platform Engineer"]);
    const added = { ...toDraft(saved), targetRoles: ["Platform Engineer", "SRE"] };
    expect(buildPreferencesPatch(saved, added)).toEqual({ targetRoles: ["Platform Engineer", "SRE"] });
    expect(buildPreferencesPatch(saved, { ...toDraft(saved), targetRoles: [] })).toEqual({ targetRoles: null });
  });
});
