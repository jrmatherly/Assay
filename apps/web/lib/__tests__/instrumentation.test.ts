/**
 * Each startup step runs on its own: a failed or slow jobs-columns check must not skip the
 * preference-keys move for that server start.
 */
const ensureJobsColumns = jest.fn();
const ensureUserPreferenceKeys = jest.fn();

jest.mock("@ever-hust/db/ensure-columns", () => ({ ensureJobsColumns, ensureUserPreferenceKeys }));
jest.mock("../startup-checks", () => ({ runStartupChecks: jest.fn() }));

import { register } from "../../instrumentation";

describe("register", () => {
  const saved = { ...process.env };
  beforeEach(() => {
    process.env.DATABASE_URL = "postgres://localhost/test";
    delete process.env.LANGFUSE_PUBLIC_KEY;
    delete process.env.LANGFUSE_SECRET_KEY;
    jest.spyOn(console, "warn").mockImplementation(() => {});
    jest.spyOn(console, "log").mockImplementation(() => {});
  });
  afterEach(() => {
    process.env = { ...saved };
    jest.restoreAllMocks();
  });

  it("moves the preference keys even when the jobs columns check fails", async () => {
    ensureJobsColumns.mockRejectedValueOnce(new Error("timeout"));
    ensureUserPreferenceKeys.mockResolvedValueOnce(undefined);

    await expect(register()).resolves.toBeUndefined();

    expect(ensureUserPreferenceKeys).toHaveBeenCalledWith("postgres://localhost/test");
  });
});
