import { randomBytes } from "node:crypto";
import { inArray } from "drizzle-orm";
import { db, users } from "@ever-hust/db";

/**
 * Opt-in integration test: `ensureUserPreferenceKeys`, run at boot, moves the chat's old
 * `preferences.skills` (skills a user "has or wants to use") into `preferences.targetSkills`
 * (skills they want to use), against a REAL Postgres. Skills a user has live in `users.skills`.
 *
 *   USER_PREFS_IT_DATABASE_URL=postgres://postgres:postgres@127.0.0.1:55441/hust_it
 *
 * The same throwaway database as user-preferences-lock.integration.test.ts (name ends in `_it` or
 * `_test`, schema pushed). Skipped when unset.
 */

const env = process.env as Record<string, string | undefined>;
const url = env.USER_PREFS_IT_DATABASE_URL;
const dbName = url ? new URL(url).pathname.replace(/^\//, "") : "";
const enabled = Boolean(url) && /(_it|_test)$/.test(dbName);
const suite = enabled ? describe : describe.skip;

// `postgres` is CommonJS (`export =`); give it a `default` so the real clients connect under Jest.
jest.mock("postgres", () => {
  const actual = jest.requireActual("postgres");
  return Object.assign(actual, { default: actual });
});

import { ensureUserPreferenceKeys } from "@ever-hust/db/ensure-columns";

suite("ensureUserPreferenceKeys (real Postgres)", () => {
  const savedDatabaseUrl = env.DATABASE_URL;
  const prefix = `prefkeys-it-${randomBytes(4).toString("hex")}`;
  const seeds: Record<string, Record<string, unknown> | null> = {
    moved: { skills: ["Go"], salaryMin: 1 },
    appended: { skills: ["Go"], targetSkills: ["Rust"] },
    notArray: { skills: "Go", timeline: "1-month" },
    neither: { salaryMin: 2 },
    nullPrefs: null,
  };
  const id = (name: string) => `${prefix}-${name}`;

  beforeAll(async () => {
    env.DATABASE_URL = url;
    await db.insert(users).values(
      Object.entries(seeds).map(([name, preferences]) => ({
        id: id(name),
        email: `${id(name)}@example.test`,
        name: "Preference keys IT",
        preferences,
      })),
    );
  });

  afterAll(async () => {
    await db.delete(users).where(inArray(users.id, Object.keys(seeds).map(id)));
    await (db as unknown as { $client: { end: () => Promise<void> } }).$client.end();
    if (savedDatabaseUrl === undefined) delete env.DATABASE_URL;
    else env.DATABASE_URL = savedDatabaseUrl;
  });

  const read = async () => {
    const rows = await db
      .select({ id: users.id, preferences: users.preferences, updatedAt: users.updatedAt })
      .from(users)
      .where(inArray(users.id, Object.keys(seeds).map(id)));
    return Object.fromEntries(rows.map((r) => [r.id.slice(prefix.length + 1), r]));
  };

  it("moves skills into targetSkills, and a second run changes nothing", async () => {
    await ensureUserPreferenceKeys(url!);
    const first = await read();

    expect(first.moved!.preferences).toEqual({ targetSkills: ["Go"], salaryMin: 1 });
    expect(first.appended!.preferences).toEqual({ targetSkills: ["Rust", "Go"] });
    expect(first.notArray!.preferences).toEqual({ timeline: "1-month" });
    expect(first.neither!.preferences).toEqual({ salaryMin: 2 });
    expect(first.nullPrefs!.preferences).toBeNull();

    await ensureUserPreferenceKeys(url!);
    const second = await read();
    expect(second).toEqual(first);
  });
});
