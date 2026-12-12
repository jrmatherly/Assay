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

// Each condition becomes plain data, so a test can read the lookup's where.
jest.mock("drizzle-orm", () => ({
  and: (...a: unknown[]) => ({ and: a }),
  eq: (c: unknown, v: unknown) => ({ eq: [c, v] }),
  ne: (c: unknown, v: unknown) => ({ ne: [c, v] }),
  inArray: (c: unknown, v: unknown) => ({ inArray: [c, v] }),
  isNotNull: (c: unknown) => ({ isNotNull: c }),
  asc: (c: unknown) => ({ asc: c }),
}));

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

  /** The ids the one lookup asked for, after checking the rest of its where. */
  const lookedUp = (): string[] => {
    expect(mockWheres).toHaveLength(1);
    const conds = (mockWheres[0] as { and: Record<string, unknown>[] }).and;
    expect(conds).toContainEqual({ eq: ["account_id", 7] });
    expect(conds).toContainEqual({ isNotNull: "thread_key" });
    expect(conds).toContainEqual({ ne: ["thread_key", ""] });
    const ids = conds.find((c) => "inArray" in c) as { inArray: [string, string[]] };
    expect(ids.inArray[0]).toBe("message_id");
    return ids.inArray[1];
  };

  it("takes a stored parent's key, a subject key from before this change included", async () => {
    mockRows = [{ threadKey: "your application" }];
    await expect(resolveThreadKey(7, headers({ messageId: "<2@x>", inReplyTo: "<1@x>" }))).resolves.toBe("your application");
    expect(lookedUp()).toEqual(["<1@x>"]);
  });

  it("hashes the first reference when no parent is stored", async () => {
    const m = headers({ messageId: "<2@x>", references: ["<root@x>", "<1@x>"] });
    await expect(resolveThreadKey(7, m)).resolves.toBe(threadKeyOf(m));
    expect(lookedUp()).toEqual(["<root@x>", "<1@x>"]);
  });

  it("looks up a parent id with a NUL in it as the same id without one", async () => {
    await resolveThreadKey(7, headers({ inReplyTo: "<a\u0000@x> " }));
    expect(lookedUp()).toEqual(["<a@x>"]);
  });

  it("looks up at most the root, the last 20 references and In-Reply-To", async () => {
    const references = Array.from({ length: 5000 }, (_, i) => `<r${i}@x>`);
    await resolveThreadKey(7, headers({ references, inReplyTo: "<r4999@x>" }));
    const ids = lookedUp();
    expect(ids.length).toBeLessThanOrEqual(22);
    expect(ids).toContain("<r0@x>");
    expect(ids).toContain("<r4999@x>");
  });

  it("drops empty and over-long ids from the lookup", async () => {
    await resolveThreadKey(7, headers({ references: ["<root@x>", " ", `<${"a".repeat(998)}@x>`] }));
    expect(lookedUp()).toEqual(["<root@x>"]);
  });

  it("makes no query for a message with no references and no In-Reply-To", async () => {
    const m = headers({ messageId: "<1@x>" });
    await expect(resolveThreadKey(7, m)).resolves.toBe(threadKeyOf(m));
    expect(mockWheres).toHaveLength(0);
  });
});
