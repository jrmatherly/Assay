import * as fs from "node:fs";
import * as path from "node:path";

/**
 * Multi-column uniqueness is a `uniqueIndex(...)`, never a table-level `unique(...)` constraint.
 *
 * `drizzle-kit push` reads a constraint's columns back with a query that has no ORDER BY. When the
 * order it gets differs from the declared one, it drops and re-adds the constraint, and it stops at
 * a prompt when the table has rows. Which constraints are hit varies by Postgres version and by
 * run. It reads an index's columns in key order, so an index never differs. A column-level
 * `.unique()` has one column and is not affected.
 */
const SCHEMA_DIR = __dirname;

describe("schema uniqueness", () => {
  const files = fs.readdirSync(SCHEMA_DIR).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"));

  it("scans the schema files", () => expect(files.length).toBeGreaterThan(10));

  it.each(files)("%s declares no table-level unique() constraint", (file) => {
    const source = fs.readFileSync(path.join(SCHEMA_DIR, file), "utf8");
    // `.unique()` is the column form. A bare `unique(` is the table form, imported from pg-core.
    expect(source).not.toMatch(/(?<![.\w])unique\(/);
  });
});
