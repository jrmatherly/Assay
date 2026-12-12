// The stored rows the lookup's select returns, and each query's where.
let mockRows: { threadKey: string | null }[] = [];
const mockWheres: unknown[] = [];

jest.mock("@ever-hust/db", () => {
  const chain = {
    from: () => chain,
    where: (w: unknown) => (mockWheres.push(w), chain),
    orderBy: () => chain,
    limit: () => Promise.resolve(mockRows),
  };
  return {
    db: { select: () => chain },
    emailMessages: { id: "id", accountId: "account_id", messageId: "message_id", threadKey: "thread_key" },
  };
});

import { normId, resolveThreadKey, threadKeyOf, type ThreadHeaders } from "../inbox-thread";

const headers = (h: Partial<ThreadHeaders>): ThreadHeaders => ({ messageId: null, inReplyTo: null, references: [], ...h });

describe("threadKeyOf", () => {
  it("gives one key to messages with different subjects and the same first reference", () => {
    const a = threadKeyOf(headers({ messageId: "<1@x>", references: ["<root@x>"] }));
    const b = threadKeyOf(headers({ messageId: "<2@y>", references: ["<root@x>", "<1@x>"] }));
    expect(a).toBe(b);
  });

  it("gives different keys to two messages with no references (subjects play no part)", () => {
    expect(threadKeyOf(headers({ messageId: "<1@acme>" }))).not.toBe(threadKeyOf(headers({ messageId: "<2@globex>" })));
  });

  it("keys a message with only In-Reply-To like the message it answers", () => {
    expect(threadKeyOf(headers({ inReplyTo: "<a@x>" }))).toBe(threadKeyOf(headers({ messageId: "<a@x>" })));
  });

  it("returns null when all three headers are missing", () => {
    expect(threadKeyOf(headers({}))).toBeNull();
  });

  it("ignores surrounding whitespace", () => {
    expect(normId(" <a@x> ")).toBe("<a@x>");
    expect(threadKeyOf(headers({ messageId: " <a@x> " }))).toBe(threadKeyOf(headers({ messageId: "<a@x>" })));
  });

  it("has the t-<32 hex> form", () => {
    expect(threadKeyOf(headers({ messageId: "<a@x>" }))).toMatch(/^t-[0-9a-f]{32}$/);
  });
});

describe("resolveThreadKey", () => {
  beforeEach(() => {
    mockRows = [];
    mockWheres.length = 0;
  });

  it("takes a stored parent's key, a subject key from before this change included", async () => {
    mockRows = [{ threadKey: "your application" }];
    await expect(resolveThreadKey(7, headers({ messageId: "<2@x>", inReplyTo: "<1@x>" }))).resolves.toBe("your application");
    expect(mockWheres).toHaveLength(1);
  });

  it("hashes the first reference when no parent is stored", async () => {
    const m = headers({ messageId: "<2@x>", references: ["<root@x>", "<1@x>"] });
    await expect(resolveThreadKey(7, m)).resolves.toBe(threadKeyOf(m));
    expect(mockWheres).toHaveLength(1);
  });

  it("makes no query for a message with no references and no In-Reply-To", async () => {
    const m = headers({ messageId: "<1@x>" });
    await expect(resolveThreadKey(7, m)).resolves.toBe(threadKeyOf(m));
    expect(mockWheres).toHaveLength(0);
  });
});
