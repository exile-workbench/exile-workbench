// S13 R2, R15a, R16, R18: the liquidity part of the Store. Reads run timed on the main-thread read connection, every
// write goes through the Store's writer as one synchronous op, and a failed write is classified by the op's own throw.
import type { Result } from '@exile-workbench/contracts';
import type { ArchiveFs } from '../archive/port.ts';
import type { ArchiveReadError } from '../archive/types.ts';
import type { StoreReadError } from '../errors.ts';
import type { ReadConnection } from '../read-conn.ts';
import type { Writer } from '../writer/writer.ts';
import {
  consumeOp,
  learnRunOp,
  type ConsumeEntry,
  type LearnReport,
  type LearnRun,
  type StoreLearner,
} from './learn-op.ts';
import { rebuildOp, type ParseRun, type RebuildReport } from './rebuild-op.ts';
import { readSeed } from './seed-lines.ts';
import { readProgress, readView, type LiquidityProgress, type StoreLiquidityView } from './view.ts';

/** `op`: the op itself threw (S5 R7's op-only class). `retry`: a store failure the next drain retries (S5 R20). */
export type LearnFailure =
  | { readonly kind: 'op'; readonly detail: string }
  | { readonly kind: 'retry'; readonly code: string; readonly detail: string };

export type LiquidityStore = {
  readonly view: (
    league: string,
    category: string | null,
  ) => Result<StoreLiquidityView, StoreReadError>;
  readonly progress: () => Result<LiquidityProgress, StoreReadError>;
  readonly learn: (
    run: LearnRun,
    ctx: { readonly gen: number; readonly learner: StoreLearner },
  ) => Promise<Result<LearnReport, LearnFailure>>;
  readonly consume: (entry: ConsumeEntry) => Promise<Result<void, LearnFailure>>;
  readonly rebuild: (ctx: {
    readonly learner: StoreLearner;
    readonly parseRun: ParseRun;
  }) => Promise<Result<RebuildReport, LearnFailure | ArchiveReadError>>;
};

type LiquidityStoreDeps = {
  readonly writer: Pick<Writer, 'submit' | 'submitDurable'>;
  readonly readDb: Pick<ReadConnection, 'db' | 'timed'>;
  readonly archiveFs: ArchiveFs;
  readonly clocks: { readonly nowMs: () => number };
  readonly yieldMacrotask: () => Promise<void>;
};

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const readFailure = (error: unknown): Result<never, StoreReadError> => ({
  ok: false,
  error: { code: 'store.read', detail: messageOf(error) },
});

/** Plan decision P5: the op's own throw decides the class, never the answer's code. */
const failureOf = (
  op: { readonly threw: () => boolean },
  error: { readonly code: string; readonly detail: string },
): LearnFailure =>
  op.threw()
    ? { kind: 'op', detail: error.detail }
    : { kind: 'retry', code: error.code, detail: error.detail };

export const createLiquidityStore = (deps: LiquidityStoreDeps): LiquidityStore => {
  const timedRead = <T>(name: string, read: () => T): Result<T, StoreReadError> => {
    try {
      return { ok: true, value: deps.readDb.timed(name, read) };
    } catch (error) {
      return readFailure(error);
    }
  };
  return {
    view: (league, category) =>
      category === null
        ? { ok: true, value: new Map() }
        : timedRead('liquidity.view', () => readView(deps.readDb.db, league, category)),
    progress: () => timedRead('liquidity.progress', () => readProgress(deps.readDb.db)),
    learn: async (run, ctx) => {
      const op = learnRunOp(
        { gen: ctx.gen, nowMs: deps.clocks.nowMs(), learner: ctx.learner },
        run,
      );
      const written = await deps.writer.submit(op);
      if (!written.ok) {
        return { ok: false, error: failureOf(op, written.error) };
      }
      const report = op.report();
      if (report === null) {
        throw new Error('liquidity.learn committed with no report');
      }
      return { ok: true, value: report };
    },
    consume: async (entry) => {
      const op = consumeOp(entry, deps.clocks.nowMs());
      const written = await deps.writer.submit(op);
      return written.ok
        ? { ok: true, value: undefined }
        : { ok: false, error: failureOf(op, written.error) };
    },
    rebuild: async (ctx) => {
      // R16: the seed is read whole before the one op is submitted; no await runs inside it.
      const seed = await readSeed({ fs: deps.archiveFs, yieldMacrotask: deps.yieldMacrotask });
      if (!seed.ok) {
        return seed;
      }
      const op = rebuildOp({
        seed: seed.value,
        learner: ctx.learner,
        nowMs: deps.clocks.nowMs(),
        parseRun: ctx.parseRun,
      });
      // Plan decision P14: a durable op runs alone and a retryable failure (disk full) settles it at once.
      const written = await deps.writer.submitDurable({ ...op, durable: true });
      if (!written.ok) {
        return { ok: false, error: failureOf(op, written.error) };
      }
      const report = op.report();
      if (report === null) {
        throw new Error('liquidity.rebuild committed with no report');
      }
      return { ok: true, value: report };
    },
  };
};
