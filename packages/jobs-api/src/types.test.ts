import { ScraperInputSchema, SiteEnum, JobTypeEnum, parseJobPost } from "./types";

describe("ScraperInputSchema", () => {
  it("should accept valid input", () => {
    const result = ScraperInputSchema.parse({
      searchTerm: "software engineer",
      location: "San Francisco",
      isRemote: true,
    });
    expect(result.searchTerm).toBe("software engineer");
    expect(result.location).toBe("San Francisco");
    expect(result.isRemote).toBe(true);
  });

  it("should apply defaults", () => {
    const result = ScraperInputSchema.parse({});
    expect(result.distance).toBe(50);
    expect(result.resultsWanted).toBe(15);
    expect(result.country).toBe("USA");
  });

  it("should accept valid site types", () => {
    const result = ScraperInputSchema.parse({
      siteType: ["linkedin", "indeed", "glassdoor"],
    });
    expect(result.siteType).toEqual(["linkedin", "indeed", "glassdoor"]);
  });

  it("should reject invalid site types", () => {
    expect(() =>
      ScraperInputSchema.parse({
        siteType: ["invalidsite"],
      })
    ).toThrow();
  });

  // The Ever Jobs request DTO takes ONE job type (`@IsEnum(JobType) jobType?: JobType`) and answers
  // 400 for an array. A job in a RESPONSE carries an array; that is `JobPostDto.jobType`, not this.
  it("takes one job type in a request, not an array", () => {
    expect(ScraperInputSchema.parse({ jobType: "contract" }).jobType).toBe("contract");
    expect(() => ScraperInputSchema.parse({ jobType: ["fulltime", "contract"] })).toThrow();
  });

  // Ever Jobs' wire value is `zip_recruiter` (its `Site` enum); it answers 400 for `ziprecruiter`.
  it("names ZipRecruiter by its wire value", () => {
    expect(ScraperInputSchema.parse({ siteType: ["zip_recruiter"] }).siteType).toEqual(["zip_recruiter"]);
    expect(() => ScraperInputSchema.parse({ siteType: ["ziprecruiter"] })).toThrow();
  });
});

describe("SiteEnum", () => {
  it("should include major job boards", () => {
    expect(SiteEnum.options).toContain("linkedin");
    expect(SiteEnum.options).toContain("indeed");
    expect(SiteEnum.options).toContain("glassdoor");
  });
});

describe("JobTypeEnum", () => {
  it("should include standard job types", () => {
    expect(JobTypeEnum.options).toContain("fulltime");
    expect(JobTypeEnum.options).toContain("parttime");
    expect(JobTypeEnum.options).toContain("contract");
    expect(JobTypeEnum.options).toContain("internship");
  });
});

describe("JobPostSchema descriptionComplete", () => {
  const base = { id: "1", site: "dice", title: "Engineer" };
  const flagOf = (value: unknown) => {
    const parsed = parseJobPost({ ...base, descriptionComplete: value });
    if (!parsed.ok) throw new Error(parsed.reason);
    return parsed.job.descriptionComplete;
  };

  it("keeps true, false and null", () => {
    expect(flagOf(true)).toBe(true);
    expect(flagOf(false)).toBe(false);
    expect(flagOf(null)).toBeNull();
  });

  it("drops an ill-typed flag without failing the job", () => {
    expect(flagOf("yes")).toBeUndefined();
  });
});
