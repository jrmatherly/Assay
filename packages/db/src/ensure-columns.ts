import postgres from "postgres";

/**
 * Ensures that all expected columns exist in the database.
 * Runs idempotent ALTER TABLE statements on startup.
 *
 * Has a hard 5-second timeout to prevent blocking app startup
 * when the database is unreachable.
 */
export async function ensureJobsColumns(databaseUrl: string): Promise<void> {
  const timeoutMs = 5_000;

  const migration = async () => {
    const sql = postgres(databaseUrl, {
      prepare: false,
      idle_timeout: 3,
      connect_timeout: 4,
      max: 1,
    });

    try {
      await sql.unsafe(`
        ALTER TABLE jobs
          ADD COLUMN IF NOT EXISTS latitude numeric,
          ADD COLUMN IF NOT EXISTS longitude numeric,
          ADD COLUMN IF NOT EXISTS work_mode text,
          ADD COLUMN IF NOT EXISTS description_complete boolean,
          ADD COLUMN IF NOT EXISTS posting_fingerprint text;
      `);
      await sql.unsafe(`
        CREATE INDEX IF NOT EXISTS jobs_lat_lng_idx ON jobs (latitude, longitude);
      `);
      console.log("[db] Schema columns verified.");
    } finally {
      await sql.end({ timeout: 2 }).catch(() => {});
    }
  };

  const timeout = new Promise<never>((_, reject) =>
    setTimeout(() => reject(new Error("Schema check timed out")), timeoutMs),
  );

  await Promise.race([migration(), timeout]);
}

/**
 * Moves the chat's old `preferences.skills` (skills a user "has or wants to use") into
 * `preferences.targetSkills`, skills they want to use; skills they have live in `users.skills`.
 * Idempotent: a row without `skills` is left alone. A `skills` that is not a list is dropped.
 * Same 5-second limit as `ensureJobsColumns`.
 */
export async function ensureUserPreferenceKeys(databaseUrl: string): Promise<void> {
  const timeoutMs = 5_000;

  const migration = async () => {
    const sql = postgres(databaseUrl, {
      prepare: false,
      idle_timeout: 3,
      connect_timeout: 4,
      max: 1,
    });

    try {
      await sql.unsafe(`
        UPDATE users
        SET preferences = (preferences - 'skills') || jsonb_build_object(
          'targetSkills',
          CASE WHEN jsonb_typeof(preferences->'targetSkills') = 'array' THEN preferences->'targetSkills' ELSE '[]'::jsonb END
            || (preferences->'skills')
        )
        WHERE preferences ? 'skills' AND jsonb_typeof(preferences->'skills') = 'array';
      `);
      await sql.unsafe(`
        UPDATE users SET preferences = preferences - 'skills' WHERE preferences ? 'skills';
      `);
    } finally {
      await sql.end({ timeout: 2 }).catch(() => {});
    }
  };

  const timeout = new Promise<never>((_, reject) =>
    setTimeout(() => reject(new Error("Preference keys check timed out")), timeoutMs),
  );

  await Promise.race([migration(), timeout]);
}
