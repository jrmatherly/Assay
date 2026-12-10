import { test, expect } from "@playwright/test";
import { assertLocalDatabase } from "./helpers/local-db-guard";

// The guard in front of the admin setup's role write (helpers/local-db-guard.ts). No server needed.

test.describe("assertLocalDatabase", () => {
  for (const url of ["postgres://u:p@localhost:5432/hust_test", "postgres://u:p@127.0.0.1:55450/e2e_local"]) {
    test(`passes for ${url}`, () => {
      expect(() => assertLocalDatabase(url)).not.toThrow();
    });
  }

  for (const url of [
    "postgres://u:p@db.example.com:5432/x",
    "postgres://u:p@db.example.com:5432/hust_test",
    "postgres://u:p@localhost:5432/hust",
    "postgres://u:p@127.0.0.1:5432/postgres",
    "postgres://u:p@localhost:5432",
    "postgres://u:p@localhost:5432/",
    "postgres://u:p@localhost:5432/%zz_test",
    undefined,
    "not a url",
  ]) {
    test(`throws for ${String(url)}`, () => {
      expect(() => assertLocalDatabase(url)).toThrow();
    });
  }
});
