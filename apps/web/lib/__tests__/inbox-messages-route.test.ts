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
jest.mock("@ever-hust/db", () => {
  // Columns are tagged with their own name so the test can read what the route selects.
  const emailMessages = new Proxy({}, { get: (_t, prop) => `col:${String(prop)}` });
  return {
    db: {
      select: (cols?: Record<string, unknown>) => {
        mockSelect(cols);
        const picked = cols
          ? Object.fromEntries(Object.keys(cols).map((k) => [k, (row as Record<string, unknown>)[k]]))
          : row;
        return { from: () => ({ where: () => ({ orderBy: () => ({ limit: async () => [picked] }) }) }) };
      },
    },
    emailMessages,
  };
});
jest.mock("drizzle-orm", () => ({ eq: jest.fn(), desc: jest.fn() }));
jest.mock("../get-session-user", () => ({ requireSessionUser: async () => ({ id: "user-1" }) }));
jest.mock("../rate-limit", () => ({ applyRateLimit: () => null }));

import { GET } from "../../app/api/inbox/messages/route";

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
});
