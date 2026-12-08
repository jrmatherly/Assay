import { describe, it, expect } from "@jest/globals";
import type { JobPostDto } from "@ever-hust/jobs-api";
import { jobCountries, outsideCountries } from "./country-filter";

function job(extra: Partial<JobPostDto> = {}): JobPostDto {
  return { id: "1", site: "greenhouse", title: "Engineer", ...extra };
}

const at = (country: string) => job({ location: { country } });
const US = new Set(["US"]);

describe("jobCountries", () => {
  it.each([
    ["United States", "US"],
    ["US", "US"],
    ["USA", "US"],
    ["u.s.a.", "US"],
    ["INDIA", "IN"],
    ["Germany", "DE"],
    ["GERMANY", "DE"],
  ])("reads %s as %s", (country, code) => {
    expect([...jobCountries(at(country))]).toEqual([code]);
  });

  // Sources leave HTML entities in locations; ingest decodes them only after this check runs.
  it.each([
    ["Bosnia &amp; Herzegovina", "BA"],
    ["Bosnia & Herzegovina", "BA"],
    ["C&ocirc;te d&#39;Ivoire", "CI"],
    ["Cura&ccedil;ao", "CW"],
  ])("reads %j as %s", (country, code) => {
    expect([...jobCountries(at(country))]).toEqual([code]);
  });

  it("decodes countryCode and locations[] too", () => {
    const found = jobCountries(job({ locations: [{ country: "Trinidad &amp; Tobago" }], countryCode: "Cura&ccedil;ao" }));
    expect([...found].sort()).toEqual(["CW", "TT"]);
  });

  it.each(["Remote", "", "Worldwide", "Anywhere", "North America"])("adds nothing for %j", (country) => {
    expect(jobCountries(at(country)).size).toBe(0);
  });

  it("reads location, every locations[] entry and countryCode", () => {
    const found = jobCountries(
      job({
        location: { country: "Brazil" },
        locations: [{ country: "Canada" }, { city: "Paris" }, { country: "Mexico" }],
        countryCode: "de",
      }),
    );
    expect([...found].sort()).toEqual(["BR", "CA", "DE", "MX"]);
  });
});

describe("outsideCountries", () => {
  it("drops a job in another country", () => {
    expect(outsideCountries(at("Singapore"), US)).toBe(true);
  });

  it("keeps a job with no recognised country", () => {
    expect(outsideCountries(job(), US)).toBe(false);
    expect(outsideCountries(at("Remote"), US)).toBe(false);
  });

  it("drops a job placed only in a region wholly outside the US", () => {
    expect(outsideCountries(at("Europe"), US)).toBe(true);
    expect(outsideCountries(job({ countryCode: "EMEA" }), US)).toBe(true);
  });

  it("keeps a job when any of its places is allowed", () => {
    expect(
      outsideCountries(
        job({ location: { country: "Brazil" }, locations: [{ country: "Brazil" }, { country: "United States" }] }),
        US,
      ),
    ).toBe(false);
    expect(outsideCountries(job({ location: { country: "Canada" }, countryCode: "US" }), US)).toBe(false);
  });

  it("drops nothing when no country is allowed", () => {
    expect(outsideCountries(at("Singapore"), new Set())).toBe(false);
  });
});
