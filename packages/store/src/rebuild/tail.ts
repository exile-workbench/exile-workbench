// The tail repair (S9 R29): per deriver, from the day file of the table's newest row by id through the stream's newest file, through the repair loop, rows inserted logged per file.
import type Database from 'better-sqlite3';
import type { Deriver, DerivedRow } from './deriver.ts';
import { DERIVERS } from './derivers.ts';
import { runRepair, type RebuildDeps, type RepairPlan, type RepairReport } from './repair.ts';

const IDENTIFIER = /^[a-z_][a-z0-9_]*$/u;
const FILE_DAY = /\/(\d{4}-\d{2}-\d{2})\.jsonl$/u;

/** The archive_file of the table's newest row by id, null for an empty table. */
const newestFile = (db: Database.Database, table: string): string | null => {
  if (!IDENTIFIER.test(table)) {
    throw new Error(`tail repair: table ${JSON.stringify(table)} is not [a-z_][a-z0-9_]*`);
  }
  const file: unknown = db
    .prepare(`SELECT "archive_file" FROM "${table}" ORDER BY "id" DESC LIMIT 1`)
    .pluck()
    .get();
  return typeof file === 'string' ? file : null;
};

/** A newest row whose file names no day reads every file: every op is idempotent (R27). */
const planOf = (db: Database.Database, deriver: Deriver<DerivedRow>): RepairPlan => {
  const file = newestFile(db, deriver.table);
  const day = file === null ? undefined : FILE_DAY.exec(file)?.[1];
  return { deriver, from: day ?? null };
};

const failed = (error: unknown): RepairReport => ({
  files: [],
  refused: [],
  incomplete: {
    reason: `tail repair: ${error instanceof Error ? error.message : String(error)}`,
    file: null,
    offset: null,
  },
});

/** R29: started after an unclean start whose quick_check passed. Never rejects: a failure is `incomplete`. */
export const runTailRepair = async (deps: RebuildDeps): Promise<RepairReport> => {
  let plans: RepairPlan[];
  try {
    plans = (deps.derivers ?? DERIVERS).map((deriver) => planOf(deps.readDb, deriver));
  } catch (error) {
    const report = failed(error);
    deps.logger.warn({ ...report.incomplete }, 'rebuild.tail_repair_incomplete');
    return report;
  }
  const report = await runRepair(deps, plans);
  for (const { file, inserted } of report.files) {
    deps.logger.info({ file, inserted }, 'rebuild.tail_repair_file');
  }
  return report;
};
