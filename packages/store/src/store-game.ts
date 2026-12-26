// The state file's game stamp and clean-shutdown flag (S5 R1, R18, R19): checked read-only before any write, stamped and flagged in one transaction.
import Database from 'better-sqlite3';
import type { Game, Result } from '@exile-workbench/contracts';
import type { StoreClocks, StoreLogger } from './deps.ts';
import type { StoreOpenError } from './errors.ts';
import { createMeta, type Meta } from './meta/meta.ts';
import type { SqlOp } from './writer/ops.ts';
import type { WriteResult } from './writer/writer.ts';

const GAME_KEY = 'store_game';
const CLEAN_KEY = 'store_clean_shutdown';
// R1: populated = a row in any of these that exists. One literal statement per table, never built by interpolation.
const POPULATED_QUERIES = {
  price_checks: 'SELECT 1 FROM price_checks LIMIT 1',
  listing_snapshots: 'SELECT 1 FROM listing_snapshots LIMIT 1',
  ninja_passes: 'SELECT 1 FROM ninja_passes LIMIT 1',
} as const;

/** What the read-only check found: no file yet, the open's game as the stamp, or an unstamped empty file. */
export type GameCheck = 'absent' | 'stamped' | 'unstamped';

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const errorCode = (error: unknown): string =>
  error instanceof Error && 'code' in error && typeof error.code === 'string' ? error.code : '';

const fail = (code: StoreOpenError['code'], detail: string): Result<never, StoreOpenError> => ({
  ok: false,
  error: { code, detail },
});

const tableExists = (db: Database.Database, name: string): boolean =>
  db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name) !==
  undefined;

const readStamp = (db: Database.Database): unknown =>
  tableExists(db, 'meta')
    ? db.prepare('SELECT value FROM meta WHERE key = ?').pluck().get(GAME_KEY)
    : undefined;

const populated = (db: Database.Database): string | null => {
  for (const [table, statement] of Object.entries(POPULATED_QUERIES)) {
    if (tableExists(db, table) && db.prepare(statement).get() !== undefined) {
      return table;
    }
  }
  return null;
};

const judge = (
  db: Database.Database,
  path: string,
  game: Game,
): Result<GameCheck, StoreOpenError> => {
  const stamp = readStamp(db);
  if (stamp === game) {
    return { ok: true, value: 'stamped' };
  }
  if (stamp !== undefined) {
    return fail('store.wrong_game', `${path} is stamped ${JSON.stringify(stamp)}, not ${game}`);
  }
  const table = populated(db);
  return table === null
    ? { ok: true, value: 'unstamped' }
    : fail('store.wrong_game', `${path} holds ${table} rows and no ${GAME_KEY} stamp`);
};

/**
 * R1 before any write: a read-only look at an existing file (setting WAL would rewrite its header).
 * A file that cannot be opened is `absent`: the read-write open that follows answers for it.
 */
export const checkGame = (path: string, game: Game): Result<GameCheck, StoreOpenError> => {
  let db: Database.Database;
  try {
    db = new Database(path, { readonly: true, fileMustExist: true });
  } catch (error) {
    return errorCode(error) === 'SQLITE_CANTOPEN'
      ? { ok: true, value: 'absent' }
      : fail('store.open', `${path}: ${messageOf(error)}`);
  }
  try {
    return judge(db, path, game);
  } catch (error) {
    return fail('store.open', `${path}: ${messageOf(error)}`);
  } finally {
    db.close();
  }
};

const writeFailed = (error: unknown): WriteResult => ({
  ok: false,
  error: { code: 'store.write', detail: messageOf(error) },
});

/**
 * After the migrations, before the writer exists: stamps the open's game on a created or unstamped file, reads
 * the clean-shutdown flag (absent = a clean first start) and writes `0`, in one transaction. The rows
 * go through the meta module (R27), its ops run at once on `db`. Returns whether the last stop was clean.
 */
export const stampOpen = async (
  db: Database.Database,
  check: GameCheck,
  deps: { readonly game: Game; readonly clocks: StoreClocks; readonly logger: StoreLogger },
): Promise<Result<boolean, StoreOpenError>> => {
  const failures: unknown[] = [];
  // Runs the op at the call, synchronously: no await before it.
  const runSync = (op: SqlOp): WriteResult => {
    try {
      op.run(db);
      return { ok: true, value: undefined };
    } catch (error) {
      failures.push(error);
      return writeFailed(error);
    }
  };
  const runNow = async (op: SqlOp): Promise<WriteResult> => {
    const result = runSync(op);
    await Promise.resolve();
    return result;
  };
  const { game, clocks, logger } = deps;
  const meta = createMeta({
    db,
    reader: db,
    writer: { submit: runNow, submitDurable: runNow },
    clocks,
    logger,
  });
  const flag = meta.get(CLEAN_KEY);
  if (!flag.ok) {
    return fail('store.open', `${CLEAN_KEY} unreadable: ${flag.error.detail}`);
  }
  // Each putDurable runs its op synchronously at the call, so both land in this one transaction.
  db.exec('BEGIN IMMEDIATE');
  const writes = [
    check === 'stamped' ? Promise.resolve() : meta.putDurable(GAME_KEY, game),
    meta.putDurable(CLEAN_KEY, '0'),
  ];
  db.exec(failures.length === 0 ? 'COMMIT' : 'ROLLBACK');
  await Promise.allSettled(writes);
  return failures.length === 0
    ? { ok: true, value: flag.value === null || flag.value === '1' }
    : fail('store.open', `stamp ${game}: ${failures.map(messageOf).join('; ')}`);
};

/** R18: `store_clean_shutdown=1`, through the meta module. */
export const markCleanShutdown = async (meta: Pick<Meta, 'putDurable'>): Promise<void> =>
  meta.putDurable(CLEAN_KEY, '1');
