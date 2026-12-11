/** GET /api/inbox/messages: the list never loads or returns body_html (an inbound row has none). */
const mockSelect = jest.fn();
const row = {
  id: 1,
  threadKey: "t",
  subject: "Interview",
  replyTo: "recruiter@acme.com",
  bodyText: "Can you talk Tuesday?",
  bodyHtml: "<p>Can you talk Tuesday?</p>",
  category: "interview",
  categoryConfidence: "high",
  sentAt: new Date("2026-12-01T10:00:00Z"),
  createdAt: new Date("2026-12-01T10:00:01Z"),
};
let mockRows: Record<string, unknown>[] = [row];
let mockSuggestions: Record<string, unknown>[] = [];
const mockFrom = jest.fn();
jest.mock("@ever-hust/db", () => {
  // Columns are tagged with their own name so the test can read what the route selects.
  const table = (name: string) => new Proxy({}, { get: (_t, prop) => `${name}:${String(prop)}` });
  const emailMessages = table("col");
  const jobs = table("jobs");
  const applications = table("applications");
  return {
    db: {
      select: (cols?: Record<string, unknown>) => ({
        from: (t: unknown) => {
          mockFrom(t === jobs ? "jobs" : t === applications ? "applications" : "email_messages");
          if (t === jobs) {
            // inArray is mocked to hand back its ids, so the double answers one job per id asked.
            return { where: async (ids: number[]) => ids.map((id) => ({ id, title: `Job ${id}`, companyName: null })) };
          }
          if (t === applications) {
            return { where: () => ({ limit: async () => mockSuggestions }) };
          }
          mockSelect(cols);
          const picked = mockRows.map((r) =>
            cols ? Object.fromEntries(Object.keys(cols).map((k) => [k, r[k]])) : r,
          );
          return { where: () => ({ orderBy: () => ({ limit: async () => picked }) }) };
        },
      }),
    },
    emailMessages,
    jobs,
    applications,
  };
});
jest.mock("drizzle-orm", () => ({
  eq: jest.fn(),
  desc: jest.fn(),
  and: jest.fn(),
  isNotNull: jest.fn(),
  inArray: (_col: unknown, ids: number[]) => ids,
}));
jest.mock("../get-session-user", () => ({ requireSessionUser: async () => ({ id: "user-1" }) }));
jest.mock("../rate-limit", () => ({ applyRateLimit: () => null }));

import { GET } from "../../app/api/inbox/messages/route";

beforeEach(() => {
  mockRows = [row];
  mockSuggestions = [];
  mockFrom.mockClear();
  mockSelect.mockClear();
});

describe("GET /api/inbox/messages", () => {
  it("selects named columns without bodyHtml and keeps the fields the view reads", async () => {
    const res = await GET();
    expect(res.status).toBe(200);
    const cols = mockSelect.mock.calls[0]![0] as Record<string, unknown> | undefined;
    expect(cols).toBeDefined();
    expect(cols).not.toHaveProperty("bodyHtml");

    const { threads } = (await res.json()) as { threads: { messages: Record<string, unknown>[] }[] };
    const msg = threads[0]!.messages[0]!;
    expect(msg).not.toHaveProperty("bodyHtml");
    expect(msg).toMatchObject({
      bodyText: "Can you talk Tuesday?",
      replyTo: "recruiter@acme.com",
      category: "interview",
      categoryConfidence: "high",
    });
  });

  it("answers no jobs and runs no jobs query when no message links a job", async () => {
    const res = await GET();
    const body = (await res.json()) as { jobs: unknown[] };
    expect(body.jobs).toEqual([]);
    expect(mockFrom).not.toHaveBeenCalledWith("jobs");
  });

  it("answers each linked job once", async () => {
    mockRows = [
      { ...row, id: 1, threadKey: "a", jobId: 3 },
      { ...row, id: 2, threadKey: "a", jobId: 3 },
      { ...row, id: 3, threadKey: "b", jobId: 5 },
    ];
    const body = (await (await GET()).json()) as { jobs: { id: number }[] };
    expect(body.jobs.map((j) => j.id).sort()).toEqual([3, 5]);
  });

  it("answers the pending suggestions the applications query returned", async () => {
    mockSuggestions = [{ applicationId: 9, jobId: 3, stage: "interviewing", emailMessageId: 1 }];
    const body = (await (await GET()).json()) as { suggestions: unknown[] };
    expect(body.suggestions).toEqual(mockSuggestions);
  });
});
