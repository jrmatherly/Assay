/**
 * POST /api/user/applications/[id]/suggestion: Approve or Decline one pending stage suggestion.
 * The request names the stage the user saw, and a suggestion that changed answers 409.
 */
const mockSetApplicationStage = jest.fn();
const mockDeclineStageSuggestion = jest.fn();
jest.mock("@ever-hust/ai", () => ({
  setApplicationStage: (...args: unknown[]) => mockSetApplicationStage(...args),
  declineStageSuggestion: (...args: unknown[]) => mockDeclineStageSuggestion(...args),
}));
jest.mock("../get-session-user", () => ({
  requireSessionUser: async () => ({ id: "user-1", email: "user@example.com" }),
}));
jest.mock("../rate-limit", () => ({ applyRateLimit: () => null }));

import { POST } from "../../app/api/user/applications/[id]/suggestion/route";

function post(id: string, rawBody: string) {
  return POST(
    new Request(`http://localhost/api/user/applications/${id}/suggestion`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: rawBody,
    }),
    { params: Promise.resolve({ id }) },
  );
}

const noMockCalled = () => {
  expect(mockSetApplicationStage).not.toHaveBeenCalled();
  expect(mockDeclineStageSuggestion).not.toHaveBeenCalled();
};

beforeEach(() => {
  mockSetApplicationStage.mockReset();
  mockDeclineStageSuggestion.mockReset();
});

describe("POST /api/user/applications/[id]/suggestion", () => {
  it.each(["3000000000", "1.5"])("answers 400 for id %j", async (id) => {
    const res = await post(id, JSON.stringify({ action: "approve", stage: "offer" }));
    expect(res.status).toBe(400);
    noMockCalled();
  });

  it.each([
    "null",
    JSON.stringify({ action: "approve" }),
    JSON.stringify({ action: "approve-all", stage: "offer" }),
    JSON.stringify({ action: "approve", stage: "ghosted" }),
  ])("answers 400 for the body %s", async (rawBody) => {
    const res = await post("7", rawBody);
    expect(res.status).toBe(400);
    noMockCalled();
  });

  it("approves the named stage only if it is still the pending one", async () => {
    mockSetApplicationStage.mockResolvedValueOnce(true);
    const res = await post("7", JSON.stringify({ action: "approve", stage: "offer" }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ id: 7, stage: "offer" });
    expect(mockSetApplicationStage).toHaveBeenCalledWith("user-1", 7, "offer", { onlyIfSuggested: true });
  });

  it("answers 409 to an approve that changed nothing", async () => {
    mockSetApplicationStage.mockResolvedValueOnce(false);
    const res = await post("7", JSON.stringify({ action: "approve", stage: "offer" }));
    expect(res.status).toBe(409);
  });

  it("declines without changing the stage", async () => {
    mockDeclineStageSuggestion.mockResolvedValueOnce(true);
    const res = await post("7", JSON.stringify({ action: "decline", stage: "offer" }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ id: 7, declined: true });
    expect(mockDeclineStageSuggestion).toHaveBeenCalledWith("user-1", 7, "offer");
    expect(mockSetApplicationStage).not.toHaveBeenCalled();
  });

  it("answers 409 to a decline that changed nothing", async () => {
    mockDeclineStageSuggestion.mockResolvedValueOnce(false);
    const res = await post("7", JSON.stringify({ action: "decline", stage: "offer" }));
    expect(res.status).toBe(409);
  });
});
