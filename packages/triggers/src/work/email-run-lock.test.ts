import type { SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { emailRunLockSql, withEmailRunLock } from "./email-run-lock";
import type { CronWorkError } from "./errors";

const dialect = new PgDialect();
const render = (q: SQL) => dialect.sqlToQuery(q);

function fakeDb(locked: boolean) {
  const statements: SQL[] = [];
  const execute = jest.fn(async (q: SQL) => {
    statements.push(q);
    return [{ locked }];
  });
  const transaction = jest.fn(async (fn: (tx: { execute: typeof execute }) => Promise<unknown>) => fn({ execute }));
  return { db: { transaction } as never, transaction, statements };
}

describe("emailRunLockSql", () => {
  it("binds each prefixed name, sorted and without repeats", () => {
    const q = render(emailRunLockSql(["job-alerts/twice_daily", "job-alerts/daily", "job-alerts/daily"]));
    expect(q.params).toEqual(["email-run/job-alerts/daily", "email-run/job-alerts/twice_daily"]);
    expect(q.sql.match(/pg_try_advisory_xact_lock/g)).toHaveLength(2);
  });

  it("weekly and daily runs take different locks (the Monday 08:00 case)", () => {
    const weekly = render(emailRunLockSql(["job-alerts/weekly"])).params;
    const daily = render(emailRunLockSql(["job-alerts/daily", "job-alerts/twice_daily"])).params;
    expect(weekly.filter((p) => daily.includes(p))).toEqual([]);
  });

  it("names the nudge lock", () => {
    expect(render(emailRunLockSql(["follow-up-nudges"])).params).toEqual(["email-run/follow-up-nudges"]);
  });
});

describe("withEmailRunLock", () => {
  it("runs the work once after one lock statement when the lock is free", async () => {
    const { db, statements } = fakeDb(true);
    const work = jest.fn(async () => {
      expect(statements).toHaveLength(1);
      return "done";
    });
    await expect(withEmailRunLock(["job-alerts/daily"], work, db)).resolves.toBe("done");
    expect(work).toHaveBeenCalledTimes(1);
    const q = render(statements[0]!);
    expect(q.sql).toContain("set_config('idle_in_transaction_session_timeout', '0', true)");
    expect(q.sql).toContain("pg_try_advisory_xact_lock(hashtext('ever-hust'), hashtext($1::text))");
    expect(q.params).toEqual(["email-run/job-alerts/daily"]);
  });

  it("answers 409 and never runs the work when the lock is held", async () => {
    const { db } = fakeDb(false);
    const work = jest.fn();
    const err = (await withEmailRunLock(["job-alerts/daily", "job-alerts/twice_daily"], work, db).catch(
      (e: unknown) => e,
    )) as CronWorkError;
    expect(err.cronStatus).toBe(409);
    expect(err.cronDetails).toEqual({ skipped: "locked" });
    expect(err.message).toBe(
      "Another email run is in progress (advisory lock held: job-alerts/daily, job-alerts/twice_daily); nothing was sent.",
    );
    expect(work).not.toHaveBeenCalled();
  });

  it("passes the work's own error through", async () => {
    const { db } = fakeDb(true);
    const boom = new Error("x");
    await expect(withEmailRunLock(["follow-up-nudges"], () => Promise.reject(boom), db)).rejects.toBe(boom);
  });

  it("refuses an empty name list without opening a transaction", async () => {
    const { db, transaction } = fakeDb(true);
    const work = jest.fn();
    await expect(withEmailRunLock([], work, db)).rejects.toThrow("withEmailRunLock needs at least one lock name");
    expect(transaction).not.toHaveBeenCalled();
    expect(work).not.toHaveBeenCalled();
  });
});
