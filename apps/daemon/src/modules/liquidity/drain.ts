// S13 R11, R14, R14a, R15, R15a, R40, R41: the drain. It learns every unconsumed run row in id order, one op per run,
// in chunks of 50 read through the `liquidity.unconsumed` heavy read, one drain at a time, after ready and after
// each priced run. Learning never delays an answer: the trigger is synchronous and the drain runs on its own.
import type { Status } from '@exile-workbench/contracts';
import {
  UnconsumedRunsSchema,
  type LearnFailure,
  type LearnReport,
  type LiquidityStore,
  type Reads,
  type StoreLearner,
  type UnconsumedRun,
} from '@exile-workbench/store';
import { parseRun } from './parse-run.ts';

/** R14: at most 50 rows per heavy read. */
const CHUNK = 50;
/** R15a: the third op-only failure of one run gives it up. */
const GIVE_UP_AT = 3;

type LiquidityStatus = NonNullable<Status['liquidity']>;

/** One of the drain's log lines: `liquidity.<what>` and its fields. */
export type DrainLine = Readonly<Record<string, unknown>> & { readonly event: string };

type DrainLogger = {
  readonly info: (line: DrainLine) => void;
  readonly warn: (line: DrainLine) => void;
  readonly error: (line: DrainLine) => void;
};

type DrainDeps = {
  readonly reads: Pick<Reads, 'run'>;
  readonly liquidity: Pick<LiquidityStore, 'progress' | 'learn' | 'consume'>;
  readonly learner: StoreLearner;
  /** R41: chunk boundaries yield the event loop only; no wall or monotonic read decides anything here. */
  readonly yieldMacrotask: () => Promise<void>;
  readonly logger: DrainLogger;
};

export type Drain = {
  /** R14a: starts a drain, or marks one pending while a drain runs. Never awaits. */
  readonly trigger: () => void;
  /** R40, from memory. */
  readonly status: () => LiquidityStatus;
  /** S30 R1: the code of the last failed read or thrown loop (its text stays in the log), null once a drain ended with none; from memory. */
  readonly lastError: () => string | null;
  /** Ends the drain after its current op and awaits it. */
  readonly stop: () => Promise<void>;
};

type Counts = { learned: number; skipped: number; unreadable: number; givenUp: number };

/** Why one call ended: `short` drained the rows it read, `full` read a full chunk, `stopped` ended the drain. */
type CallEnd = 'short' | 'full' | 'stopped';

const logReport = (logger: DrainLogger, checkId: number, report: LearnReport): void => {
  for (const outlier of report.outliers) {
    logger.info({ event: 'liquidity.outlier', checkId, ...outlier });
  }
  for (const rebase of report.rebases) {
    logger.info({ event: 'liquidity.rebased', checkId, ...rebase });
  }
};

const detailOf = (failure: LearnFailure): string =>
  failure.kind === 'op' ? failure.detail : `${failure.code}: ${failure.detail}`;

/** P9: the rows a call saw and did not consume; a full chunk may hide more behind it. */
const backlogOf = (read: number, stoppedAt: number | null): number => {
  if (stoppedAt === null) {
    return 0;
  }
  return read === CHUNK ? CHUNK : read - stoppedAt;
};

type ConsumedEntry = Extract<ReturnType<typeof parseRun>, { readonly kind: 'consume' }>['entry'];

const zeroCounts = (): Counts => ({ learned: 0, skipped: 0, unreadable: 0, givenUp: 0 });

/** The drain's state and its steps; `createDrain` hands out the four functions. */
class DrainRunner {
  private position: { afterId: number; gen: number } | null = null;
  private running: Promise<void> | null = null;
  private active = false;
  private pending = false;
  private stopped = false;
  // R15a: op-only failures per run, this process only (a restart resets them).
  private readonly failures = new Map<number, number>();
  private readonly memory: {
    backlog: number;
    unreadable: number;
    stuck: LiquidityStatus['stuck'];
  } = {
    backlog: 0,
    unreadable: 0,
    stuck: null,
  };
  // The current call's counts, reset at each call.
  private counts: Counts = zeroCounts();
  private error: string | null = null;
  // Whether the running drain failed: a drain that did not clears `error` at its end, never before.
  private failed = false;

  private readonly deps: DrainDeps;

  constructor(deps: DrainDeps) {
    this.deps = deps;
  }

  trigger(): void {
    if (this.stopped) {
      return;
    }
    if (this.active) {
      this.pending = true;
      return;
    }
    // Set before the loop starts: a trigger from inside its first synchronous step must not start a second one.
    this.active = true;
    this.running = this.loop()
      .catch((thrown: unknown) => {
        const error = thrown instanceof Error ? thrown.message : String(thrown);
        this.deps.logger.error({ event: this.fail('liquidity.drain_failed'), error });
      })
      .finally(() => {
        this.error = this.failed ? this.error : null;
        this.active = false;
        this.running = null;
        // A trigger between `loop()` returning and here only marked pending: it starts the next drain.
        if (this.pending && !this.stopped) {
          this.pending = false;
          this.trigger();
        }
      });
  }

  status(): LiquidityStatus {
    return {
      backlog: this.memory.backlog,
      unreadable: this.memory.unreadable,
      stuck: this.memory.stuck,
    };
  }

  lastError(): string | null {
    return this.error;
  }

  async stop(): Promise<void> {
    this.stopped = true;
    await this.running;
  }

  /** Holds the running drain's failure by its code, which it answers: a detail may hold a path, so it never leaves the log. */
  private fail(code: string): string {
    this.failed = true;
    this.error = code;
    return code;
  }

  private start(): boolean {
    if (this.position !== null) {
      return true;
    }
    const progress = this.deps.liquidity.progress();
    if (!progress.ok) {
      this.fail(progress.error.code);
      this.deps.logger.error({ event: 'liquidity.progress_failed', error: progress.error.detail });
      return false;
    }
    this.position = { afterId: progress.value.lastCheckId, gen: progress.value.gen };
    this.memory.unreadable = progress.value.unreadable;
    return true;
  }

  private async readChunk(afterId: number): Promise<UnconsumedRun[] | null> {
    const read = await this.deps.reads.run('liquidity.unconsumed', { afterId, limit: CHUNK });
    if (!read.ok) {
      this.deps.logger.error({
        event: 'liquidity.read_failed',
        code: this.fail(read.error.code),
        error: read.error.detail,
      });
      return null;
    }
    const parsed = UnconsumedRunsSchema.safeParse(read.value);
    if (!parsed.success) {
      const error = parsed.error.message;
      this.deps.logger.error({ event: this.fail('liquidity.read_failed'), error });
      return null;
    }
    return parsed.data;
  }

  /** R15a: a retryable store failure never counts; the next trigger retries. */
  private onRetry(checkId: number, failure: LearnFailure): boolean {
    this.deps.logger.warn({ event: 'liquidity.not_learned', checkId, error: detailOf(failure) });
    const held = this.failures.get(checkId);
    this.memory.stuck = held === undefined ? null : { checkId, failures: held };
    return false;
  }

  /** One run's failure: true when the drain goes on (the run was given up and consumed). */
  private async onFailure(
    at: { readonly gen: number; readonly checkId: number },
    failure: LearnFailure,
  ): Promise<boolean> {
    if (failure.kind === 'retry') {
      return this.onRetry(at.checkId, failure);
    }
    const count = (this.failures.get(at.checkId) ?? 0) + 1;
    this.failures.set(at.checkId, count);
    if (count < GIVE_UP_AT) {
      this.deps.logger.warn({
        event: 'liquidity.not_learned',
        checkId: at.checkId,
        error: failure.detail,
        failures: count,
      });
      this.memory.stuck = { checkId: at.checkId, failures: count };
      return false;
    }
    return this.giveUp(at, failure.detail, count);
  }

  private async giveUp(
    at: { readonly gen: number; readonly checkId: number },
    error: string,
    count: number,
  ): Promise<boolean> {
    const detail = `op failed ${String(GIVE_UP_AT)} times: ${error}`;
    this.deps.logger.warn({
      event: 'liquidity.run_given_up',
      checkId: at.checkId,
      failures: count,
      error,
    });
    const consumed = await this.deps.liquidity.consume({
      gen: at.gen,
      checkId: at.checkId,
      kind: 'unreadable',
      detail,
    });
    if (!consumed.ok) {
      this.deps.logger.warn({
        event: 'liquidity.not_learned',
        checkId: at.checkId,
        error: detailOf(consumed.error),
      });
      return false;
    }
    this.failures.delete(at.checkId);
    this.memory.unreadable += 1;
    this.memory.stuck = null;
    this.counts.givenUp += 1;
    return true;
  }

  /** A run R11 consumes without learning: skipped or unreadable. */
  private async consumeEntry(gen: number, checkId: number, entry: ConsumedEntry): Promise<boolean> {
    const consumed = await this.deps.liquidity.consume({ ...entry, gen });
    if (!consumed.ok) {
      return this.onFailure({ gen, checkId }, consumed.error);
    }
    this.counts[entry.kind] += 1;
    this.memory.unreadable += entry.kind === 'unreadable' ? 1 : 0;
    return true;
  }

  /** One run in id order: true when the drain goes on past it. */
  private async consumeRow(gen: number, row: UnconsumedRun): Promise<boolean> {
    const parsed = parseRun(row);
    if (parsed.kind === 'consume') {
      return this.consumeEntry(gen, row.id, parsed.entry);
    }
    const learned = await this.deps.liquidity.learn(parsed.run, {
      gen,
      learner: this.deps.learner,
    });
    if (!learned.ok) {
      return this.onFailure({ gen, checkId: row.id }, learned.error);
    }
    logReport(this.deps.logger, row.id, learned.value);
    this.failures.delete(row.id);
    this.memory.stuck = null;
    this.counts.learned += 1;
    return true;
  }

  /** Consumes `rows` in order from `position`: the index of the first row not consumed, or null when all were. */
  private async consumeRows(gen: number, rows: readonly UnconsumedRun[]): Promise<number | null> {
    for (const [index, row] of rows.entries()) {
      if (this.stopped || !(await this.consumeRow(gen, row))) {
        return index;
      }
      this.advance(row.id);
    }
    return null;
  }

  private advance(afterId: number): void {
    if (this.position !== null) {
      this.position = { ...this.position, afterId };
    }
  }

  private async drainCall(): Promise<CallEnd> {
    const { position } = this;
    if (position === null) {
      return 'stopped';
    }
    const rows = await this.readChunk(position.afterId);
    if (rows === null) {
      return 'stopped';
    }
    this.counts = zeroCounts();
    const stoppedAt = await this.consumeRows(position.gen, rows);
    this.memory.backlog = backlogOf(rows.length, stoppedAt);
    this.deps.logger.info({ event: 'liquidity.drained', read: rows.length, ...this.counts });
    if (stoppedAt !== null) {
      return 'stopped';
    }
    return rows.length === CHUNK ? 'full' : 'short';
  }

  private async loop(): Promise<void> {
    this.failed = false;
    if (!this.start()) {
      return;
    }
    for (;;) {
      this.pending = false;
      const end = await this.drainCall();
      await this.deps.yieldMacrotask();
      // R14a: a full chunk reads on; a short one reads once more only when a trigger came meanwhile.
      if (this.ended(end)) {
        return;
      }
    }
  }

  private ended(end: CallEnd): boolean {
    return end === 'stopped' || this.stopped || (end === 'short' && !this.pending);
  }
}

export const createDrain = (deps: DrainDeps): Drain => {
  const runner = new DrainRunner(deps);
  return {
    trigger: () => {
      runner.trigger();
    },
    status: () => runner.status(),
    lastError: () => runner.lastError(),
    stop: async () => runner.stop(),
  };
};
