---
name: db-migration
description: Create and apply a Drizzle ORM database migration for the Hust platform
disable-model-invocation: true
---

# Database Migration Skill

Create and apply Drizzle ORM schema changes for the Hust PostgreSQL database (Supabase).

Read `.claude/rules/database.md` first: it lists the locking and upsert invariants on `user_jobs`, `applications` and `users.preferences`.

## Workflow

1. **Understand the change**: Parse the user's request to determine what schema changes are needed (new table, new column, modify column, add index, etc.)

2. **Edit the schema**: Modify the appropriate file(s) in `packages/db/src/schema/` (one file per area; list the directory to find the right one). For example:
   - `users.ts` — Users plus the BetterAuth tables (sessions, accounts, verifications)
   - `jobs.ts` — Job listings from external API
   - `user-jobs.ts` — User-job relationships (favorited, hidden, applied)
   - `applications.ts` — Application tracking
   - `chat.ts` — Chat sessions and messages
   - `referrals.ts`, `organizations.ts` — Referrals, organizations, members, invitations
   - `index.ts` — Re-exports all tables (update if adding new tables)

3. **Update exports**: If adding a new table, export it from `packages/db/src/schema/index.ts`. `packages/db/src/index.ts` re-exports everything from there.

4. **Apply to a local database**: Run `pnpm --filter @ever-hust/db exec drizzle-kit push --verbose --strict`, read the statements it prints, and confirm only if they match the intent. A plain `pnpm db:push` applies them without printing or asking. The schema is push-managed: the release's migrate image runs `drizzle-kit push` too (`.deploy/web/Dockerfile`, the `migrate` stage). The SQL files in `packages/db/drizzle/` are stale, so do not run `db:generate` or `db:migrate`.

5. **Verify**: Run `pnpm --filter @ever-hust/db check-types` to ensure types are correct.

## Schema Conventions

- Use `pgTable()` from `drizzle-orm/pg-core`
- Primary keys: `text("id").primaryKey()` for the BetterAuth tables, `uuid("id").primaryKey().defaultRandom()` for chat sessions, chat messages and agent instances, and `integer("id").primaryKey().generatedAlwaysAsIdentity()` for the rest (routes parse an int4 id with `parsePositiveIntId` and a uuid with `z.string().uuid()`)
- Timestamps: Include `createdAt`, and `updatedAt` on rows that change, with `timestamp().notNull().defaultNow()`
- JSON columns: Use `jsonb()` with `.$type<T>()` for type safety
- Foreign keys: Use `.references(() => table.column, { onDelete: "cascade" })` where appropriate
- Enums: Use `text("col", { enum: [...] })` pattern (not pgEnum)
- Naming: snake_case for column names in DB, camelCase for TypeScript property names
