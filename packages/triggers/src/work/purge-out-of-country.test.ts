import { describe, it, expect } from "@jest/globals";
import type { Database } from "@ever-hust/db";
import { classifyStoredJob, runPurgeOutOfCountry } from "./purge-out-of-country";

const US = new Set(["US"]);
const job = (fields: Record<string, unknown>) => ({ id: "x1", site: "lever", title: "Engineer", ...fields });

describe("classifyStoredJob", () => {
  it("marks a job placed only outside the allowed countries as outside, with the countries found", () => {
    expect(classifyStoredJob(job({ location: { city: "Berlin", country: "Germany" } }), US)).toEqual({
      kind: "outside",
      countries: ["DE"],
    });
  });

  it("keeps a job open to any allowed country (US plus Canada)", () => {
    const raw = job({ location: { country: "Canada" }, locations: [{ country: "Canada" }, { country: "United States" }] });
    expect(classifyStoredJob(raw, US)).toEqual({ kind: "allowed" });
  });

  it("reads countryCode and a non-US region like the sync's filter", () => {
    expect(classifyStoredJob(job({ countryCode: "gb" }), US)).toEqual({ kind: "outside", countries: ["GB"] });
    expect(classifyStoredJob(job({ location: { country: "EMEA" } }), US)).toEqual({ kind: "outside", countries: ["region"] });
  });

  // Before Trommel 0.9.0 the shared parser kept only the first of several countries, so "Canada
  // or US" was stored as Canada; the raw label still names the US.
  it.each([
    [{ location: { text: "Canada or US", country: "Canada" } }],
    [{ location: { name: "Toronto / U.S.", country: "Canada" } }],
    [{ location: { city: "Remote (USA)", country: "Canada" } }],
    [{ location: { country: "Canada" }, locations: [{ country: "Canada", text: "united states" }] }],
    [{ location: { text: "Canada, U.S.A.", country: "Canada" } }],
    [{ location: { text: "Canada &amp; United States of America", country: "Canada" } }],
  ])("keeps an outside job whose location labels name the US: %j", (fields) => {
    expect(classifyStoredJob(job(fields), US)).toEqual({ kind: "us-mention", countries: ["CA"] });
  });

  it("reads a US label as a reason to keep only when the US is allowed", () => {
    const raw = job({ location: { text: "Germany or US", country: "Germany" } });
    expect(classifyStoredJob(raw, new Set(["CA"]))).toEqual({ kind: "outside", countries: ["DE"] });
  });

  it.each([["Australia"], ["Russia"], ["Busan"], ["Plus Ultra"], ["USB Lab"]])(
    "does not read %s as naming the US",
    (text) => {
      expect(classifyStoredJob(job({ location: { text, country: "Canada" } }), US)).toEqual({
        kind: "outside",
        countries: ["CA"],
      });
    },
  );

  // One malformed element makes parseJobPost drop the whole locations array (old rows kept it
  // unvalidated), so the raw array is read too before a row counts as outside.
  it("keeps a job whose raw locations name an allowed country even when one element is malformed", () => {
    const raw = job({ location: { country: "Canada" }, locations: [{ country: "USA" }, null] });
    expect(classifyStoredJob(raw, US)).toEqual({ kind: "allowed" });
    const labelled = job({ location: { country: "Canada" }, locations: [{ text: "Remote, US" }, 7] });
    expect(classifyStoredJob(labelled, US)).toEqual({ kind: "us-mention", countries: ["CA"] });
  });

  // Trommel sends location as an object, but a stored row with a plain-text location loses it in
  // parseJobPost; its text still counts as a label.
  it("reads a plain-text location as a label", () => {
    expect(classifyStoredJob(job({ location: "Remote, USA", countryCode: "CA" }), US)).toEqual({
      kind: "us-mention",
      countries: ["CA"],
    });
  });

  it("keeps a job with no recognised country", () => {
    expect(classifyStoredJob(job({ location: { city: "Remote", country: "North America" } }), US)).toEqual({
      kind: "no-country",
    });
    expect(classifyStoredJob(job({}), US)).toEqual({ kind: "no-country" });
  });

  it("keeps raw data that does not parse as a job", () => {
    expect(classifyStoredJob(null, US)).toEqual({ kind: "unparsable" });
    expect(classifyStoredJob("text", US)).toEqual({ kind: "unparsable" });
    expect(classifyStoredJob({ site: "lever", location: { country: "Germany" } }, US)).toEqual({ kind: "unparsable" });
  });
});

describe("runPurgeOutOfCountry input checks", () => {
  // Any database access fails the test: these must be refused before the walk starts.
  const untouchable = new Proxy({} as Database, {
    get() {
      throw new Error("the database was touched");
    },
  });

  it("refuses an empty country list, from the request or the environment", async () => {
    await expect(runPurgeOutOfCountry({ countries: [], database: untouchable, env: {} })).rejects.toMatchObject({
      cronStatus: 400,
    });
    await expect(runPurgeOutOfCountry({ database: untouchable, env: { JOBS_SYNC_COUNTRIES: " " } })).rejects.toMatchObject({
      cronStatus: 400,
    });
  });

  it("refuses an unknown country code instead of dropping it", async () => {
    await expect(runPurgeOutOfCountry({ countries: ["US", "XX"], database: untouchable, env: {} })).rejects.toMatchObject({
      cronStatus: 400,
      message: expect.stringContaining("XX"),
    });
  });
});
