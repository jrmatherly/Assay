/**
 * POST /api/inbox/send: one validated recipient, and reply headers built from the stored
 * message being answered, never from the client.
 */
const mockSendMail = jest.fn();
const mockAppendToSent = jest.fn();
jest.mock("../mail", () => ({
  sendMail: (...a: unknown[]) => mockSendMail(...a),
  appendToSent: (...a: unknown[]) => mockAppendToSent(...a),
}));
const mockAfter: Array<() => Promise<unknown>> = [];
jest.mock("next/server", () => ({
  ...jest.requireActual("next/server"),
  after: (fn: () => Promise<unknown>) => mockAfter.push(fn),
}));

const mockResolveThreadKey = jest.fn();
jest.mock("../inbox-thread", () => ({
  normId: jest.requireActual("../inbox-thread").normId,
  resolveThreadKey: (...a: unknown[]) => mockResolveThreadKey(...a),
}));

jest.mock("../inbox", () => ({
  loadAccount: async () => ({ id: 5 }),
  resolveMailConfig: async () => ({ email: "me@example.com" }),
}));
jest.mock("../get-session-user", () => ({ requireNonGuestUser: async () => ({ id: "user-1" }) }));
const mockRateLimit = jest.fn();
jest.mock("../rate-limit", () => ({ applyRateLimit: (...a: unknown[]) => mockRateLimit(...a) }));

jest.mock("drizzle-orm", () => ({
  and: (...a: unknown[]) => ({ and: a }),
  eq: (col: unknown, value: unknown) => ({ eq: [col, value] }),
}));

let mockParentRows: Record<string, unknown>[] = [];
const mockWhere = jest.fn();
const mockValues = jest.fn();
jest.mock("@ever-hust/db", () => ({
  db: {
    select: () => ({
      from: () => ({
        where: (w: unknown) => {
          mockWhere(w);
          return { limit: async () => mockParentRows };
        },
      }),
    }),
    insert: () => ({ values: async (v: unknown) => mockValues(v) }),
  },
  emailMessages: { id: "email_messages.id", userId: "email_messages.user_id" },
}));

import { POST } from "../../app/api/inbox/send/route";

function post(body: Record<string, unknown>) {
  return POST(
    new Request("http://localhost/api/inbox/send", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ to: "them@example.org", subject: "Re: Hi", body: "Thanks", ...body }),
    }),
  );
}

const FALLBACK = "<no-message-id.0123456789abcdef0123456789abcdef@assay.invalid>";

beforeEach(() => {
  mockParentRows = [];
  mockWhere.mockReset();
  mockValues.mockReset();
  mockRateLimit.mockReset().mockReturnValue(null);
  mockSendMail.mockReset().mockResolvedValue({ messageId: "<sent@example.com>", raw: Buffer.from("raw") });
  mockAppendToSent.mockReset().mockResolvedValue(true);
  mockAfter.length = 0;
  mockResolveThreadKey.mockReset().mockResolvedValue("t-resolved");
});

describe("POST /api/inbox/send", () => {
  it("rate limits on the user's inboxSend tier", async () => {
    await post({});
    expect(mockRateLimit).toHaveBeenCalledWith("user-1", "inboxSend");
  });

  it("refuses a comma list of recipients and sends nothing", async () => {
    const res = await post({ to: "a@example.com, b@example.net" });
    expect(res.status).toBe(400);
    expect(mockSendMail).not.toHaveBeenCalled();
  });

  it("refuses a message id that is not in this user's inbox", async () => {
    const res = await post({ replyToMessageId: 7 });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("That message is not in your inbox");
    expect(mockSendMail).not.toHaveBeenCalled();
    expect(JSON.stringify(mockWhere.mock.calls[0]![0])).toContain(
      JSON.stringify({ eq: ["email_messages.user_id", "user-1"] }),
    );
    expect(JSON.stringify(mockWhere.mock.calls[0]![0])).toContain(JSON.stringify({ eq: ["email_messages.id", 7] }));
  });

  it("builds In-Reply-To and References from the stored parent", async () => {
    mockParentRows = [{ messageId: "<p@x>", referencesHeader: "<r@x> <q@x>", threadKey: null }];
    const res = await post({ replyToMessageId: 7 });
    expect(res.status).toBe(200);
    expect(mockSendMail.mock.calls[0]![1]).toMatchObject({ inReplyTo: "<p@x>", references: ["<r@x>", "<q@x>", "<p@x>"] });
    expect(mockResolveThreadKey).toHaveBeenCalledWith(5, {
      messageId: "<sent@example.com>",
      inReplyTo: "<p@x>",
      references: ["<r@x>", "<q@x>", "<p@x>"],
    });
    expect(mockValues.mock.calls[0]![0]).toMatchObject({
      inReplyTo: "<p@x>",
      referencesHeader: "<r@x> <q@x> <p@x>",
      threadKey: "t-resolved",
      toAddrs: "them@example.org",
    });
  });

  it("leaves out the header a stored reference smuggles in, and keeps the newest twenty", async () => {
    mockParentRows = [{ messageId: "<p@x>", referencesHeader: "<a@x>\r\nBcc: e@x", threadKey: null }];
    await post({ replyToMessageId: 7 });
    // Split on whitespace, the line break and the header text it carried drop out.
    expect(mockSendMail.mock.calls[0]![1].references).toEqual(["<a@x>", "<p@x>"]);
    expect(JSON.stringify(mockSendMail.mock.calls[0]![1])).not.toContain("Bcc");

    const thirty = Array.from({ length: 30 }, (_, i) => `<r${i}@x>`);
    mockParentRows = [{ messageId: "<p@x>", referencesHeader: thirty.join(" "), threadKey: null }];
    await post({ replyToMessageId: 7 });
    expect(mockSendMail.mock.calls[1]![1].references).toEqual([...thirty.slice(11), "<p@x>"]);
  });

  it("never sends plan 1's fallback key, which no other mail server knows", async () => {
    mockParentRows = [{ messageId: FALLBACK, referencesHeader: "<r@x>", threadKey: null }];
    const res = await post({ replyToMessageId: 7 });
    expect(res.status).toBe(200);
    const mail = mockSendMail.mock.calls[0]![1];
    expect(mail).not.toHaveProperty("inReplyTo");
    expect(mail.references).toEqual(["<r@x>"]);

    mockParentRows = [{ messageId: "<p@x>", referencesHeader: `<r@x> ${FALLBACK}`, threadKey: null }];
    await post({ replyToMessageId: 7 });
    expect(mockSendMail.mock.calls[1]![1].references).toEqual(["<r@x>", "<p@x>"]);
  });

  it("keeps a fallback-key parent's thread", async () => {
    mockParentRows = [{ messageId: FALLBACK, referencesHeader: null, threadKey: "t-0123" }];
    await post({ replyToMessageId: 7 });
    expect(mockValues.mock.calls[0]![0]).toMatchObject({ threadKey: "t-0123" });
  });

  it("sends a new message with neither reply header", async () => {
    await post({});
    const mail = mockSendMail.mock.calls[0]![1];
    expect(mail).not.toHaveProperty("inReplyTo");
    expect(mail).not.toHaveProperty("references");
    expect(mockWhere).not.toHaveBeenCalled();
  });

  it("saves the Sent copy after the response, and a failed copy changes nothing the user sees", async () => {
    const error = jest.spyOn(console, "error").mockImplementation(() => undefined);
    mockAppendToSent.mockRejectedValue(Object.assign(new Error("them@example.org over quota"), { code: "OVERQUOTA" }));
    const res = await post({});
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ sent: true });
    expect(mockValues).toHaveBeenCalledTimes(1);
    expect(mockAppendToSent).not.toHaveBeenCalled();

    expect(mockAfter).toHaveLength(1);
    await mockAfter[0]!();
    expect(mockAppendToSent).toHaveBeenCalledWith({ email: "me@example.com" }, Buffer.from("raw"));
    expect(error).toHaveBeenCalledWith("[api/inbox/send] Sent copy not saved:", "OVERQUOTA");
    expect(JSON.stringify(error.mock.calls)).not.toContain("them@example.org");
    error.mockRestore();
  });

  it("answers sent when the insert fails after the mail went out, and still saves the Sent copy", async () => {
    const error = jest.spyOn(console, "error").mockImplementation(() => undefined);
    mockValues.mockRejectedValue(
      Object.assign(new Error("insert ... them@example.org"), { cause: { code: "57014" } }),
    );
    const res = await post({});
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ sent: true });
    expect(mockAfter).toHaveLength(1);
    expect(error).toHaveBeenCalledWith("[api/inbox/send] sent but not stored:", "57014");
    expect(JSON.stringify(error.mock.calls)).not.toContain("them@example.org");
    error.mockRestore();
  });

  it("stores the row with no thread key when the key lookup fails", async () => {
    const error = jest.spyOn(console, "error").mockImplementation(() => undefined);
    mockResolveThreadKey.mockRejectedValue(Object.assign(new Error("boom"), { code: "ECONNRESET" }));
    const res = await post({});
    expect(res.status).toBe(200);
    expect(mockValues.mock.calls[0]![0]).toMatchObject({ threadKey: null });
    expect(mockAfter).toHaveLength(1);
    error.mockRestore();
  });
});
