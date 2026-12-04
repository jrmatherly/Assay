/**
 * Comprehensive tests for subscription-gate.ts —
 * in-memory rate limiting, subscription checking, and peek functions.
 */

type MockUserRow = { subscriptionStatus: string; isAnonymous: boolean };
let mockUserRows: MockUserRow[] = [];
let mockSelected: Record<string, unknown> | undefined;
jest.mock("@ever-hust/db", () => {
  const chain = {
    select: (fields: Record<string, unknown>) => {
      mockSelected = fields;
      return chain;
    },
    from: () => chain,
    where: () => chain,
    limit: async () => mockUserRows,
  };
  return {
    db: chain,
    users: { subscriptionStatus: "users.subscription_status", isAnonymous: "users.is_anonymous" },
  };
});
jest.mock("drizzle-orm", () => ({ eq: () => ({}) }));

const PAYMENTS_FLAG = "NEXT_PUBLIC_HUST_PAYMENTS_ENABLED";

describe("subscription-gate rate limiting", () => {
  // Reset module between tests to clear in-memory counters
  let mod: typeof import("../subscription-gate");

  beforeEach(async () => {
    jest.resetModules();
    mod = await import("../subscription-gate");
  });

  // ── peekRateLimit ─────────────────────────────────────────────────────

  describe("peekRateLimit", () => {
    it("returns full remaining when no usage exists", () => {
      const result = mod.peekRateLimit("test:unused", 5, 86_400_000);
      expect(result).toEqual({ used: 0, remaining: 5, limit: 5 });
    });

    it("does not increment counters (read-only)", () => {
      const first = mod.peekRateLimit("test:peek-only", 10, 86_400_000);
      const second = mod.peekRateLimit("test:peek-only", 10, 86_400_000);
      expect(first).toEqual(second);
      expect(first.used).toBe(0);
    });

    it("reflects actual usage after rate limit checks", async () => {
      // Use 3 messages
      await mod.checkMessageLimit("peek-reflect-user");
      await mod.checkMessageLimit("peek-reflect-user");
      await mod.checkMessageLimit("peek-reflect-user");

      const stats = mod.peekMessageUsage("peek-reflect-user");
      expect(stats.used).toBe(3);
      expect(stats.remaining).toBe(7);
      expect(stats.limit).toBe(10);
    });
  });

  // ── checkMessageLimit (10/day) ────────────────────────────────────────

  describe("checkMessageLimit", () => {
    it("allows first message for a new user", async () => {
      const result = await mod.checkMessageLimit("msg-new");
      expect(result.allowed).toBe(true);
      expect(result.remaining).toBe(9);
    });

    it("decrements remaining on each call", async () => {
      const r1 = await mod.checkMessageLimit("msg-decrement");
      const r2 = await mod.checkMessageLimit("msg-decrement");
      const r3 = await mod.checkMessageLimit("msg-decrement");

      expect(r1.remaining).toBe(9);
      expect(r2.remaining).toBe(8);
      expect(r3.remaining).toBe(7);
    });

    it("blocks after 10 messages are sent", async () => {
      for (let i = 0; i < 10; i++) {
        const r = await mod.checkMessageLimit("msg-exhaust");
        expect(r.allowed).toBe(true);
      }

      const blocked = await mod.checkMessageLimit("msg-exhaust");
      expect(blocked.allowed).toBe(false);
      expect(blocked.remaining).toBe(0);
    });

    it("keeps blocking on subsequent calls after limit", async () => {
      for (let i = 0; i < 10; i++) {
        await mod.checkMessageLimit("msg-keep-blocked");
      }

      // Multiple calls after limit should all be blocked
      const r1 = await mod.checkMessageLimit("msg-keep-blocked");
      const r2 = await mod.checkMessageLimit("msg-keep-blocked");
      expect(r1.allowed).toBe(false);
      expect(r2.allowed).toBe(false);
    });

    it("isolates different users", async () => {
      // User A uses 5 messages
      for (let i = 0; i < 5; i++) {
        await mod.checkMessageLimit("msg-user-a");
      }

      // User B should still have full quota
      const userB = await mod.checkMessageLimit("msg-user-b");
      expect(userB.allowed).toBe(true);
      expect(userB.remaining).toBe(9);
    });
  });

  // ── Peek usage functions ──────────────────────────────────────────────

  describe("peek usage functions", () => {
    it("peekMessageUsage returns zero for unused user", () => {
      const stats = mod.peekMessageUsage("unused-peek-1");
      expect(stats).toEqual({ used: 0, remaining: 10, limit: 10 });
    });

    it("peekMessageUsage does not increment counter", async () => {
      await mod.checkMessageLimit("peek-no-inc");
      const p1 = mod.peekMessageUsage("peek-no-inc");
      const p2 = mod.peekMessageUsage("peek-no-inc");
      expect(p1.used).toBe(1);
      expect(p2.used).toBe(1); // unchanged
    });
  });

  // ── checkSubscription ─────────────────────────────────────────────────

  describe("checkSubscription", () => {
    it("is exported as an async function", () => {
      expect(typeof mod.checkSubscription).toBe("function");
    });

    describe.each([
      ["OFF", undefined],
      ["ON", "true"],
    ])("with payments %s", (label, flag) => {
      const previous = process.env[PAYMENTS_FLAG];
      beforeEach(() => {
        if (flag === undefined) delete process.env[PAYMENTS_FLAG];
        else process.env[PAYMENTS_FLAG] = flag;
      });
      afterEach(() => {
        if (previous === undefined) delete process.env[PAYMENTS_FLAG];
        else process.env[PAYMENTS_FLAG] = previous;
      });

      const gate = async (row: MockUserRow) => {
        mockUserRows = [row];
        return mod.checkSubscription("user-1");
      };

      it("gives a subscriber no limits", async () => {
        const result = await gate({ subscriptionStatus: "active", isAnonymous: false });
        expect(result).toMatchObject({ isActive: true, limits: null });
      });

      it(label === "OFF" ? "gives a user with no subscription no limits" : "gives a user with no subscription the free limits", async () => {
        const result = await gate({ subscriptionStatus: "free", isAnonymous: false });
        expect(result.isActive).toBe(label === "OFF");
        expect(result.limits === null).toBe(label === "OFF");
        expect(mockSelected).toHaveProperty("isAnonymous");
      });

      it("gives a guest the free limits", async () => {
        const result = await gate({ subscriptionStatus: "free", isAnonymous: true });
        expect(result.isActive).toBe(false);
        expect(result.limits).toMatchObject({ messagesPerDay: 10 });
      });
    });
  });

  // ── Edge cases ────────────────────────────────────────────────────────

  describe("edge cases", () => {
    it("peek and check use consistent state", async () => {
      const userId = "consistent-state";
      await mod.checkMessageLimit(userId);
      await mod.checkMessageLimit(userId);

      const peekStats = mod.peekMessageUsage(userId);
      const checkResult = await mod.checkMessageLimit(userId);

      // After peek (2 used), check should decrement to 3 used
      expect(peekStats.used).toBe(2);
      expect(checkResult.remaining).toBe(7); // 10 - 3
    });
  });
});
