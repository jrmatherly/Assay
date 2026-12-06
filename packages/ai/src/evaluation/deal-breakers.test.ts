import { verifyDealBreakerHits } from "./deal-breakers";

const jobText = [
  "Night Shift Supervisor",
  "Acme Logistics",
  "Reno, NV",
  "60000–70000 USD",
  "You will work rotating night shifts and travel 50% of the time to client sites.",
].join("\n");

describe("verifyDealBreakerHits", () => {
  it("keeps a hit whose quote is in the job text", () => {
    expect(
      verifyDealBreakerHits(
        [{ breaker: "No night shifts", evidence: "work rotating night shifts" }],
        ["No night shifts"],
        jobText,
      ),
    ).toEqual([{ breaker: "No night shifts", evidence: "work rotating night shifts" }]);
  });

  it("drops a hit whose quote the job text does not contain", () => {
    expect(
      verifyDealBreakerHits(
        [{ breaker: "No night shifts", evidence: "mandatory weekend on-call" }],
        ["No night shifts"],
        jobText,
      ),
    ).toEqual([]);
  });

  it("drops a hit for a deal-breaker the user never saved", () => {
    expect(
      verifyDealBreakerHits(
        [{ breaker: "No travel", evidence: "travel 50% of the time" }],
        ["No night shifts"],
        jobText,
      ),
    ).toEqual([]);
  });

  it("matches across case and whitespace and stores the user's own spelling", () => {
    expect(
      verifyDealBreakerHits(
        [{ breaker: "  no TRAVEL ", evidence: "TRAVEL  50%   of the\ntime" }],
        ["No travel"],
        jobText,
      ),
    ).toEqual([{ breaker: "No travel", evidence: "TRAVEL  50%   of the\ntime" }]);
  });

  it("drops a quote shorter than eight characters", () => {
    expect(
      verifyDealBreakerHits([{ breaker: "No travel", evidence: " travel " }], ["No travel"], jobText),
    ).toEqual([]);
    expect(
      verifyDealBreakerHits([{ breaker: "No travel", evidence: "travel 5" }], ["No travel"], jobText),
    ).toEqual([{ breaker: "No travel", evidence: "travel 5" }]);
  });

  it.each([
    ["a curly apostrophe against a straight one", "You\u2019ll be on call nights", "You'll be on call nights"],
    ["a non-breaking hyphen against a hyphen", "on\u2011call rotation weekly", "on-call rotation weekly"],
    ["an em dash against a hyphen", "nights \u2014 weekends too", "nights - weekends too"],
    ["decomposed against composed accents", "Caf\u00e9 night manager", "Cafe\u0301 night manager"],
  ])("matches %s", (_, posting, quote) => {
    expect(
      verifyDealBreakerHits([{ breaker: "No nights", evidence: quote }], ["No nights"], `Title\n${posting}`),
    ).toEqual([{ breaker: "No nights", evidence: quote }]);
  });

  it("drops a quote or breaker longer than the stored block allows", () => {
    const longQuote = "travel 50% of the time ".repeat(14);
    expect(
      verifyDealBreakerHits([{ breaker: "No travel", evidence: longQuote }], ["No travel"], longQuote),
    ).toEqual([]);
    const longBreaker = `No travel ${"x".repeat(200)}`;
    expect(
      verifyDealBreakerHits([{ breaker: longBreaker, evidence: "travel 50%" }], [longBreaker], jobText),
    ).toEqual([]);
  });

  it("keeps at most ten hits", () => {
    const breakers = Array.from({ length: 11 }, (_, i) => `Breaker ${i}`);
    const hits = breakers.map((breaker) => ({ breaker, evidence: "travel 50% of the time" }));
    expect(verifyDealBreakerHits(hits, breakers, jobText)).toHaveLength(10);
  });

  it("never backs a hit with the untrusted tag or a Remote line the model saw but the job text lacks", () => {
    expect(
      verifyDealBreakerHits(
        [
          { breaker: "No on-site work", evidence: "Remote: false" },
          { breaker: "No agencies", evidence: 'source="job posting"' },
        ],
        ["No on-site work", "No agencies"],
        jobText,
      ),
    ).toEqual([]);
  });

  it("keeps one hit per deal-breaker", () => {
    expect(
      verifyDealBreakerHits(
        [
          { breaker: "No travel", evidence: "travel 50%" },
          { breaker: "no travel", evidence: "client sites" },
        ],
        ["No travel"],
        jobText,
      ),
    ).toEqual([{ breaker: "No travel", evidence: "travel 50%" }]);
  });
});
