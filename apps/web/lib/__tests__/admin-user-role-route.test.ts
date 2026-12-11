/**
 * PATCH /api/admin/users/[userId]/role. With Pocket ID role groups set, a Pocket ID user's role is
 * rewritten from their groups at every sign-in, so the admin page refuses to raise it (409) rather
 * than let the change silently revert. Lowering it to user is allowed: it revokes access at once.
 */
type Row = Record<string, unknown>;

const mockState = {
  users: [] as Row[],
  accounts: [] as Row[],
  updates: [] as Row[],
};

// Each select resolves to the rows of the table it reads, filtered by the eq() conditions.
jest.mock("@ever-hust/db", () => {
  type Cond = { col: { table: string; column: string }; val: unknown }[];
  const select = () => ({
    from: (table: { _name: "users" | "accounts" }) => ({
      where: (cond: Cond) => ({
        limit: async () =>
          mockState[table._name].filter((row) => cond.every((c) => row[c.col.column] === c.val)),
      }),
    }),
  });
  const update = () => ({
    set: (values: Row) => ({
      where: async (cond: Cond) => {
        mockState.updates.push(values);
        for (const row of mockState.users) if (cond.every((c) => row[c.col.column] === c.val)) Object.assign(row, values);
      },
    }),
  });
  return { db: { select, update } };
});
jest.mock("@ever-hust/db/schema", () => {
  const table = (name: string, columns: string[]) =>
    Object.fromEntries([["_name", name], ...columns.map((column) => [column, { table: name, column }])]);
  return {
    users: table("users", ["id", "name", "email", "role", "updatedAt"]),
    accounts: table("accounts", ["id", "userId", "providerId"]),
  };
});
jest.mock("drizzle-orm", () => ({
  eq: (col: unknown, val: unknown) => [{ col, val }],
  and: (...conds: unknown[][]) => conds.flat(),
}));
// The real requireRole reads the role from the database; these tests are about what follows it.
jest.mock("../auth-roles", () => ({
  requireRole: async () => ({ id: "admin-1", email: "admin@example.com", role: "admin" }),
}));
jest.mock("../rate-limit", () => ({ applyRateLimit: () => null }));

import { PATCH } from "../../app/api/admin/users/[userId]/role/route";

const patch = (userId: string, role: string) =>
  PATCH(
    new Request(`http://localhost/api/admin/users/${userId}/role`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ role }),
    }),
    { params: Promise.resolve({ userId }) },
  );

describe("PATCH /api/admin/users/[userId]/role", () => {
  const saved = { ...process.env };
  beforeEach(() => {
    mockState.users = [{ id: "u1", name: "U", email: "u@example.com", role: "user" }];
    mockState.accounts = [];
    mockState.updates = [];
    process.env.POCKET_ID_ADMIN_GROUPS = "assay_admins";
    delete process.env.POCKET_ID_RECRUITER_GROUPS;
  });
  afterEach(() => {
    process.env = { ...saved };
  });

  it("answers 409 for a Pocket ID user while role groups are set, and leaves the row", async () => {
    mockState.accounts = [{ id: "a1", userId: "u1", providerId: "pocket-id" }];
    const res = await patch("u1", "admin");
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({
      error: "This user's role comes from Pocket ID groups; it can only be lowered to user here",
    });
    expect(mockState.updates).toEqual([]);
    expect(mockState.users[0]!.role).toBe("user");
  });

  it("answers 409 when raising a Pocket ID admin's role to recruiter", async () => {
    mockState.users[0]!.role = "admin";
    mockState.accounts = [{ id: "a1", userId: "u1", providerId: "pocket-id" }];
    expect((await patch("u1", "recruiter")).status).toBe(409);
    expect(mockState.users[0]!.role).toBe("admin");
  });

  it("lowers a Pocket ID user's role to user while role groups are set", async () => {
    mockState.users[0]!.role = "admin";
    mockState.accounts = [{ id: "a1", userId: "u1", providerId: "pocket-id" }];
    const res = await patch("u1", "user");
    expect(res.status).toBe(200);
    expect(mockState.users[0]!.role).toBe("user");
  });

  it("changes the role of a user without a Pocket ID account", async () => {
    mockState.accounts = [{ id: "a1", userId: "u1", providerId: "github" }];
    const res = await patch("u1", "recruiter");
    expect(res.status).toBe(200);
    expect(mockState.users[0]!.role).toBe("recruiter");
  });

  it("changes a Pocket ID user's role with the role groups unset", async () => {
    delete process.env.POCKET_ID_ADMIN_GROUPS;
    mockState.accounts = [{ id: "a1", userId: "u1", providerId: "pocket-id" }];
    const res = await patch("u1", "recruiter");
    expect(res.status).toBe(200);
    expect(mockState.users[0]!.role).toBe("recruiter");
  });
});
