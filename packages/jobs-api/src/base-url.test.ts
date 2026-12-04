import {
  describe,
  it,
  expect,
  beforeEach,
  afterEach,
  jest,
} from "@jest/globals";
import type { ScraperInput } from "./types";

const INPUT: ScraperInput = { searchTerm: "x", distance: 50, resultsWanted: 15, country: "USA" };
const UNSET = "EVER_JOBS_API_URL is not set. Job sync needs the URL of an Ever Jobs API.";
const originalUrl = process.env.EVER_JOBS_API_URL;
const originalFetch = global.fetch;
let fetchMock: jest.Mock<typeof fetch>;

/** Import ./index fresh, so its module-level read of EVER_JOBS_API_URL sees `value`. */
async function loadWithUrl(value: string | undefined) {
  if (value === undefined) delete process.env.EVER_JOBS_API_URL;
  else process.env.EVER_JOBS_API_URL = value;
  jest.resetModules();
  return import("./index");
}

beforeEach(() => {
  fetchMock = jest.fn<typeof fetch>(async () =>
    new Response("[]", { status: 200, headers: { "content-type": "application/json" } })
  );
  global.fetch = fetchMock;
});

afterEach(() => {
  global.fetch = originalFetch;
  if (originalUrl === undefined) delete process.env.EVER_JOBS_API_URL;
  else process.env.EVER_JOBS_API_URL = originalUrl;
});

const cases: [string, string | undefined][] = [["unset", undefined], ["blank", ""], ["whitespace", "   "]];

describe("EverJobsClient without a base URL", () => {
  it("exports the unset message", async () => {
    const { EVER_JOBS_URL_UNSET } = await loadWithUrl(undefined);
    expect(EVER_JOBS_URL_UNSET).toBe(UNSET);
  });

  it.each(cases)("with the URL %s, search rejects before any request", async (_label, value) => {
    const { EverJobsClient } = await loadWithUrl(value);
    const client = new EverJobsClient();
    await expect(client.searchJobs(INPUT)).rejects.toThrow(UNSET);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each(cases)("with the URL %s, openSearchStream rejects before any request", async (_label, value) => {
    const { EverJobsClient } = await loadWithUrl(value);
    const client = new EverJobsClient();
    await expect(client.openSearchStream(INPUT, { dispatcher: null })).rejects.toThrow(UNSET);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each(cases)("with the URL %s, analyzeJobs rejects before any request", async (_label, value) => {
    const { EverJobsClient } = await loadWithUrl(value);
    const client = new EverJobsClient();
    await expect(client.analyzeJobs(INPUT)).rejects.toThrow(UNSET);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("never trips the circuit breaker", async () => {
    const { EverJobsClient, EverJobsApiError } = await loadWithUrl(undefined);
    const client = new EverJobsClient();
    for (let i = 0; i < 7; i++) {
      const error = await client.searchJobs(INPUT).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(EverJobsApiError);
      expect((error as Error).message).toBe(UNSET);
    }
    expect(client.getCircuitState()).toBe("closed");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("EverJobsClient with an explicit base URL", () => {
  it.each(["https://jobs.internal:3001", "https://jobs.internal:3001/"])(
    "requests %s even when the environment has none, without a double slash",
    async (url) => {
      const { EverJobsClient } = await loadWithUrl(undefined);
      const client = new EverJobsClient(url);
      await client.searchJobs(INPUT);
      expect(String(fetchMock.mock.calls[0]?.[0])).toMatch(/^https:\/\/jobs\.internal:3001\/api\/jobs\/search/);
    }
  );
});
