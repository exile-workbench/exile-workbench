// quick_check after an unclean start (S5 R19): ready first, then one PRAGMA quick_check on its own read connection; a failure stops every write for good.
import Database from 'better-sqlite3';
import type { Result } from '@exile-workbench/contracts';
import type { Appender } from './archive/appender.ts';
import type { StoreClocks, StoreLogger } from './deps.ts';
import type { Health } from './health.ts';
import type { Writer } from './writer/writer.ts';

/** One quick_check of the file at `path`: `Ok` when SQLite answers `ok`, else its answer. Injectable for AC39. */
export type QuickCheckRun = (path: string) => Promise<Result<true, string>>;

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const refused = (error: unknown): Result<never, string> => ({ ok: false, error: messageOf(error) });

/** The real check: a dedicated read-only connection, exempt from R25's long-read bound. */
export const runQuickCheck: QuickCheckRun = async (path) => {
  // The check is synchronous: the await keeps the seam async for the injected fake.
  await Promise.resolve();
  let db: Database.Database | null = null;
  try {
    db = new Database(path, { readonly: true, fileMustExist: true });
    const rows = db.pragma('quick_check', { simple: false });
    const lines = (Array.isArray(rows) ? rows : []).map((row: unknown) =>
      typeof row === 'object' && row !== null ? Object.values(row).map(String).join(' ') : '',
    );
    return lines.length === 1 && lines[0] === 'ok'
      ? { ok: true, value: true }
      : { ok: false, error: lines.join('; ') };
  } catch (error) {
    return refused(error);
  } finally {
    db?.close();
  }
};

export type QuickCheckDeps = {
  readonly run: QuickCheckRun;
  readonly path: string;
  readonly health: Pick<Health, 'setQuickCheck'>;
  readonly writer: Pick<Writer, 'halt'>;
  readonly appender: Pick<Appender, 'halt'>;
  readonly clocks: StoreClocks;
  readonly logger: StoreLogger;
};

export type QuickCheck = {
  /** True once a check failed: close then leaves the file as it is. */
  readonly failed: () => boolean;
  /** Stops a check not yet started and ignores the outcome of a running one. */
  readonly cancel: () => void;
};

/** Starts the check on the next macrotask, after `openStore` resolved (R19: ready first). */
export const startQuickCheck = (deps: QuickCheckDeps): QuickCheck => {
  let cancelled = false;
  let failed = false;
  const apply = (outcome: Result<true, string>): void => {
    if (cancelled) {
      return;
    }
    if (outcome.ok) {
      deps.health.setQuickCheck('ok');
      return;
    }
    failed = true;
    const detail = `quick_check failed: ${outcome.error}`;
    deps.logger.error({ path: deps.path, error: outcome.error }, 'store quick_check failed');
    deps.health.setQuickCheck('failed');
    deps.writer.halt({ code: 'store.corrupt', detail });
    deps.appender.halt(detail);
  };
  const cancelStart = deps.clocks.setTimeout(() => {
    deps
      .run(deps.path)
      .catch(refused)
      .then(apply)
      .catch((error: unknown) => {
        deps.logger.error({ error: messageOf(error) }, 'store quick_check outcome not applied');
      });
  }, 0);
  return {
    failed: () => failed,
    cancel: () => {
      cancelled = true;
      cancelStart();
    },
  };
};
