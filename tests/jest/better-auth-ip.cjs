/**
 * Jest-only stand-in for `@better-auth/core/utils/ip`: loads the REAL module through Node's own
 * loader, as `unpdf.cjs` beside it does and for the same reason (ES modules only, Jest runs CJS).
 * packages/auth/src/client-ip.ts imports it, so both the auth and web-lib projects need it.
 */
const { createRequire } = process.getBuiltinModule("node:module");

module.exports = createRequire(__filename)("@better-auth/core/utils/ip");
