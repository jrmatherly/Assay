import postgres from "postgres";

/** Columns of `jobs` a pod needs before its first query, with their types. */
const JOBS_COLUMNS: Record<string, string> = {
  latitude: "numeric",
  longitude: "numeric",
  work_mode: "text",
  description_complete: "boolean",
  posting_fingerprint: "text",
};

/** Rejects with `message` after `ms`, and clears its timer once `work` settles. */
async function withTimeout(
  work: Promise<void>,
  ms: number,
  message: string,
): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), ms);
  });
  try {
    await Promise.race([work, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Ensures that the `jobs` columns in {@link JOBS_COLUMNS} and `jobs_lat_lng_idx` exist. Reads the
 * catalog and alters only what is missing, under a 2-second lock timeout.
 *
 * Has a hard 5-second timeout to prevent blocking app startup
 * when the database is unreachable.
 */
export async function ensureJobsColumns(databaseUrl: string): Promise<void> {
  const migration = async () => {
    const sql = postgres(databaseUrl, {
      prepare: false,
      idle_timeout: 3,
      connect_timeout: 4,
      max: 1,
    });

    try {
      // Read the catalog first: even a no-op ALTER waits for ACCESS EXCLUSIVE on `jobs`, and every
      // read of `jobs` queues behind it. The migrate job normally leaves nothing missing.
      const present = new Set(
        (
          await sql<{ attname: string }[]>`
            select attname from pg_attribute
            where attrelid = to_regclass('jobs') and attnum > 0 and not attisdropped`
        ).map((row) => row.attname),
      );
      const [index] = await sql<{ found: boolean }[]>`
        select to_regclass('jobs_lat_lng_idx') is not null as found`;
      const missing = Object.keys(JOBS_COLUMNS).filter(
        (name) => !present.has(name),
      );
      if (missing.length === 0 && index!.found) {
        console.log("[db] Schema columns verified.");
        return;
      }

      await sql.unsafe(`SET lock_timeout = '2s'`);
      if (missing.length > 0) {
        await sql.unsafe(
          `ALTER TABLE jobs ${missing
            .map(
              (name) =>
                `ADD COLUMN IF NOT EXISTS ${name} ${JOBS_COLUMNS[name]}`,
            )
            .join(", ")};`,
        );
      }
      await sql.unsafe(`
        CREATE INDEX IF NOT EXISTS jobs_lat_lng_idx ON jobs (latitude, longitude);
      `);
      console.log(
        `[db] Added jobs columns: ${missing.join(", ") || "none"}; index ensured.`,
      );
    } finally {
      await sql.end({ timeout: 2 }).catch(() => {});
    }
  };

  await withTimeout(migration(), 5_000, "Schema check timed out");
}

/**
 * Moves the chat's old `preferences.skills` (skills a user "has or wants to use") into
 * `preferences.targetSkills`, skills they want to use; skills they have live in `users.skills`.
 * Idempotent: a row without `skills` is left alone. A `skills` that is not a list is dropped.
 * Same 5-second limit as `ensureJobsColumns`.
 */
export async function ensureUserPreferenceKeys(
  databaseUrl: string,
): Promise<void> {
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

  await withTimeout(migration(), 5_000, "Preference keys check timed out");
}
