/**
 * Loads a REAL auth instance from index.ts under a given environment. index.ts reads the
 * environment at import, so each call loads it afresh. better-auth ships ES modules only and Jest
 * runs CJS, so the real modules come from Node's own loader, as in better-auth-contract.test.ts.
 * The database is better-auth's memory adapter in place of Drizzle and Postgres.
 */
import type { Auth } from "./index";

jest.mock("better-auth", () =>
  process.getBuiltinModule("node:module").createRequire(__filename)("better-auth"),
);
// jest.config.ts maps better-auth/api to the stand-in for this project; here it is the real one.
jest.mock("better-auth/api", () =>
  process.getBuiltinModule("node:module").createRequire(__filename)("better-auth/api"),
);
jest.mock("better-auth/plugins", () =>
  process.getBuiltinModule("node:module").createRequire(__filename)("better-auth/plugins"),
);
// A fresh in-memory database per load: OAuth state is stored there, and nothing reaches Postgres.
jest.mock("better-auth/adapters/drizzle", () => {
  const { memoryAdapter } = process.getBuiltinModule("node:module").createRequire(__filename)(
    "better-auth/adapters/memory",
  ) as { memoryAdapter: (db: Record<string, unknown[]>) => unknown };
  return {
    drizzleAdapter: () => memoryAdapter({ user: [], session: [], account: [], verification: [] }),
  };
});
jest.mock("@ever-hust/db/client", () => ({ db: {} }));
jest.mock("./migrate-anonymous-user", () => ({ migrateAnonymousUserData: jest.fn() }));
jest.mock("@ever-hust/supabase/storage", () => ({ deleteUserFiles: jest.fn() }));

const BASE_ENV = {
  BETTER_AUTH_SECRET: "test-secret-at-least-32-characters-long",
  BETTER_AUTH_URL: "http://localhost:8443",
};

/** A value of undefined removes the variable. The environment is restored after the load. */
export function loadAuth(env: Record<string, string | undefined> = {}): Auth {
  const vars = { ...BASE_ENV, ...env };
  const saved = Object.fromEntries(Object.keys(vars).map((k) => [k, process.env[k]]));
  const apply = (values: Record<string, string | undefined>) => {
    for (const [k, v] of Object.entries(values)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  };
  apply(vars);
  try {
    let auth: Auth | undefined;
    jest.isolateModules(() => {
      auth = (require("./index") as { auth: Auth }).auth;
    });
    return auth!;
  } finally {
    apply(saved);
  }
}
