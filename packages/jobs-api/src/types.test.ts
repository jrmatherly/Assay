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

  // Trommel 0.9.0 deleted these sources: naming one in siteType is a 400.
  it("offers no site Trommel has deleted", () => {
    for (const site of ["naukri", "joinrise", "echojobs"]) expect(SiteEnum.safeParse(site).success).toBe(false);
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

describe("JobPostSchema postingFingerprint", () => {
  const base = { id: "1", site: "dice", title: "Engineer" };
  const fingerprintOf = (value: unknown) => {
    const parsed = parseJobPost({ ...base, postingFingerprint: value });
    if (!parsed.ok) throw new Error(parsed.reason);
    return parsed.job.postingFingerprint;
  };

  it("keeps a well-formed postingFingerprint", () => {
    const fingerprint = "v1:" + "a".repeat(64);
    expect(fingerprintOf(fingerprint)).toBe(fingerprint);
  });

  it("drops a malformed postingFingerprint without failing the job", () => {
    for (const value of ["", "v1:" + "A".repeat(64), "v1:" + "a".repeat(63), "sha256:" + "a".repeat(64), 42]) {
      expect(fingerprintOf(value)).toBeUndefined();
    }
  });
});

describe("JobPostSchema locations and countryCode", () => {
  const base = { id: "1", site: "greenhouse", title: "Engineer" };
  const parse = (extra: Record<string, unknown>) => {
    const parsed = parseJobPost({ ...base, ...extra });
    if (!parsed.ok) throw new Error(parsed.reason);
    return parsed.job;
  };

  it("keeps locations and countryCode", () => {
    const job = parse({
      locations: [{ city: "Toronto", country: "Canada" }, { country: "United States" }],
      countryCode: "US",
    });
    expect(job.locations).toEqual([{ city: "Toronto", country: "Canada" }, { country: "United States" }]);
    expect(job.countryCode).toBe("US");
  });

  it("drops a malformed locations or countryCode without failing the job", () => {
    const job = parse({ locations: "Canada", countryCode: 7 });
    expect(job.locations).toBeUndefined();
    expect(job.countryCode).toBeUndefined();
    expect(parse({ locations: [null], countryCode: null }).locations).toBeUndefined();
    expect(parse({ locations: [{ country: 3 }] }).locations).toEqual([{}]);
  });
});
