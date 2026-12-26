// The per-file row count (S9 R17, R27): one grouped scan of a derived table by archive_file, the table checked before it is quoted.
import type Database from 'better-sqlite3';
import { z } from 'zod';
import type { HeavyRead } from '../read-worker/types.ts';

type FileCount = { readonly file: string; readonly rows: number };

/** The answer of `rebuild.countsByFile`: one row per archive file. */
export const CountsByFileSchema: z.ZodType<readonly FileCount[]> = z
  .array(z.object({ file: z.string(), rows: z.number().int().nonnegative() }).readonly())
  .readonly();

const ParamsSchema = z.object({ table: z.string().min(1) });

// The table exists and has archive_file: only then is its name quoted into the statement.
const assertCountable = (db: Database.Database, table: string): void => {
  const listed =
    db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table) !==
    undefined;
  if (!listed) {
    throw new Error(`rebuild.countsByFile: no table ${table}`);
  }
  const columns: unknown[] = db.prepare('SELECT name FROM pragma_table_info(?)').pluck().all(table);
  if (!columns.includes('archive_file')) {
    throw new Error(`rebuild.countsByFile: table ${table} has no archive_file`);
  }
};

const quoted = (name: string): string => `"${name.replaceAll('"', '""')}"`;

/** One grouped statement: archive_file has no index, so one scan beats one per file. */
export const countsByFile: HeavyRead<{ table: string }, readonly { file: string; rows: number }[]> =
  {
    name: 'rebuild.countsByFile',
    sample: { table: 'listing_snapshots' },
    params: ParamsSchema,
    run: (db, { table }) => {
      assertCountable(db, table);
      const rows = db
        .prepare(
          `SELECT "archive_file" AS file, COUNT(*) AS rows FROM ${quoted(table)} GROUP BY "archive_file" ORDER BY "archive_file"`,
        )
        .all();
      return CountsByFileSchema.parse(rows);
    },
  } as const;
