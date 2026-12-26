// The writer (S5 R6, R13, R17, R19, R20, R24): one queue of SQLite ops, batches of up to 500 on the next macrotask, outage retry and the queue bound.
import type { Result } from '@exile-workbench/contracts';
import type { StoreLogger } from '../deps.ts';
import type { StoreWriteError } from '../errors.ts';
import {
  createBatchRunner,
  type BatchOutcome,
  type BatchRunner,
  type BatchRunnerDeps,
} from './batch-runner.ts';
import { createOutage, type Outage } from './outage.ts';
import type { SqlOp } from './ops.ts';

// S5 R6: a batch takes at most 500 ops.
const BATCH_MAX = 500;
// S5 R20 and the queue bound model: 2000 ops or 64 MB of queued bytes.
const QUEUE_MAX_OPS = 2000;
const QUEUE_MAX_BYTES = 67_108_864;

export type WriteResult = Result<void, StoreWriteError>;

/** The runner's deps, passed to it: `fault` and `commitFault` are the specs' fake database, `durableFull` S9 R30's switch. */
export type WriterDeps = BatchRunnerDeps;

type WriterState = {
  readonly writable: boolean;
  readonly lastWriteError: string | null;
  readonly queued: number;
  readonly rejected: number;
  readonly refusedOps: number;
};

export type Writer = {
  readonly submit: (op: SqlOp) => Promise<WriteResult>;
  /** R17, R20: own transaction right after the running batch, ahead of the queue, never retried. */
  readonly submitDurable: (op: SqlOp) => Promise<WriteResult>;
  /** R19: every queued and later op resolves with `error`, writable false for good. */
  readonly halt: (error: StoreWriteError) => void;
  /** The appender's `onResult` (R20). */
  // eslint-disable-next-line no-restricted-syntax -- the S5 plan's Task 8 seam names onResult(ok: boolean, detail), this is its binding
  readonly noteAppend: (ok: boolean, detail: string) => void;
  readonly state: () => WriterState;
  /** Runs the batch waiting for its retry at once (R21), resolving when that attempt ends. */
  readonly retryNow: () => Promise<void>;
  /** R21: the free-space floor and the probe append passed, so a lone durable failure is over. A failing batch stays failing until it commits. */
  readonly writableChecked: () => void;
  /** Resolves when the queue is empty and no batch runs, when a failed batch waits for its retry, or when halted. */
  readonly drain: () => Promise<void>;
};

/** One submitted op: `op` is what the runner sees, its `onFirstFailure` the writer's once-guard. */
type Entry = {
  readonly op: SqlOp;
  readonly fail: (error: unknown) => void;
  readonly settle: (result: WriteResult) => void;
};

const writeError = (detail: string): WriteResult => ({
  ok: false,
  error: { code: 'store.write', detail },
});

const ok = (): WriteResult => ({ ok: true, value: undefined });

const describeError = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/** Wraps `op` so its caller settles once, and its `onFirstFailure` runs once and never throws (R13). */
const entryOf = (op: SqlOp, resolve: (result: WriteResult) => void, logger: StoreLogger): Entry => {
  let settled = false;
  const settle = (result: WriteResult): void => {
    if (!settled) {
      settled = true;
      resolve(result);
    }
  };
  const callback = op.onFirstFailure;
  if (callback === undefined) {
    return { op, fail: () => undefined, settle };
  }
  let failed = false;
  const fail = (error: unknown): void => {
    if (failed) {
      return;
    }
    failed = true;
    try {
      callback(error);
    } catch (thrown) {
      logger.error({ op: op.kind, error: describeError(thrown) }, 'store op onFirstFailure threw');
    }
    settle(writeError(describeError(error)));
  };
  return { op: { ...op, onFirstFailure: fail }, fail, settle };
};

/** The writer's state and loop: one loop at a time, durable ops first, then the queue in batches. */
class WriterCore {
  private readonly runner: BatchRunner;
  private readonly outage: Outage;
  private readonly deps: WriterDeps;
  private readonly entries = new Map<SqlOp, Entry>();
  private readonly durables: Entry[] = [];
  private readonly drainWaiters: (() => void)[] = [];
  private queue: Entry[] = [];
  private queuedBytes = 0;
  private inFlight: ReadonlySet<Entry> = new Set();
  private running: Promise<void> | null = null;
  private cancelStart: (() => void) | null = null;
  private haltedWith: StoreWriteError | null = null;
  private rejected = 0;
  private refusedOps = 0;

  public constructor(deps: WriterDeps) {
    this.deps = deps;
    this.runner = createBatchRunner(deps);
    this.outage = createOutage(deps.clocks);
  }

  public async submit(op: SqlOp): Promise<WriteResult> {
    if (this.haltedWith !== null) {
      return { ok: false, error: this.haltedWith };
    }
    if (this.queue.length >= QUEUE_MAX_OPS || this.queuedBytes + op.bytes > QUEUE_MAX_BYTES) {
      this.rejected += 1;
      const detail = `queue holds ${String(this.queue.length)} ops, ${String(this.queuedBytes)} bytes`;
      return { ok: false, error: { code: 'store.queue_full', detail } };
    }
    return new Promise<WriteResult>((resolve) => {
      const entry = entryOf(op, resolve, this.deps.logger);
      this.entries.set(entry.op, entry);
      this.queue.push(entry);
      this.queuedBytes += op.bytes;
      this.schedule();
    });
  }

  public async submitDurable(op: SqlOp): Promise<WriteResult> {
    if (this.haltedWith !== null) {
      return { ok: false, error: this.haltedWith };
    }
    return new Promise<WriteResult>((resolve) => {
      const entry = entryOf(op, resolve, this.deps.logger);
      this.entries.set(entry.op, entry);
      this.durables.push(entry);
      this.start();
    });
  }

  public halt(error: StoreWriteError): void {
    this.haltedWith = error;
    this.outage.halt(error.detail);
    this.cancelStart?.();
    this.cancelStart = null;
    // The batch in flight settles at its outcome: a committed op answers Ok.
    for (const entry of [...this.queue, ...this.durables.splice(0)]) {
      if (!this.inFlight.has(entry)) {
        entry.settle({ ok: false, error });
      }
    }
    this.queue = this.queue.filter((entry) => this.inFlight.has(entry));
    this.queuedBytes = this.queue.reduce((sum, entry) => sum + entry.op.bytes, 0);
    this.notifyDrain();
  }

  public appendSucceeded(): void {
    this.outage.appendSucceeded();
  }

  public appendFailed(detail: string): void {
    this.outage.appendFailed(detail);
  }

  public state(): WriterState {
    return {
      writable: this.outage.writable(),
      lastWriteError: this.outage.lastWriteError(),
      queued: this.queue.length,
      rejected: this.rejected,
      refusedOps: this.refusedOps,
    };
  }

  public async retryNow(): Promise<void> {
    if (this.haltedWith !== null) {
      return;
    }
    if (this.outage.cancelRetry()) {
      this.start();
      await this.running;
      // A loop that was ending when the retry was asked starts a new one in its finally.
      await this.running;
    }
  }

  public writableChecked(): void {
    if (this.haltedWith === null) {
      this.outage.durableCommitted();
    }
  }

  public async drain(): Promise<void> {
    if (this.idle()) {
      return;
    }
    await new Promise<void>((resolve) => {
      this.drainWaiters.push(resolve);
    });
  }

  /** Nothing runs until a caller or a timer acts: halted, empty, or a failed batch waiting for its retry. */
  private idle(): boolean {
    if (this.haltedWith !== null || this.running !== null) {
      return this.haltedWith !== null;
    }
    return (this.queue.length === 0 && this.durables.length === 0) || this.outage.waiting();
  }

  private notifyDrain(): void {
    if (this.idle()) {
      for (const resolve of this.drainWaiters.splice(0)) {
        resolve();
      }
    }
  }

  /** R6: the next macrotask after an op is queued while no batch runs, no deliberate delay. */
  private schedule(): void {
    if (this.running === null && this.cancelStart === null && !this.outage.waiting()) {
      this.cancelStart = this.deps.clocks.setTimeout(() => {
        this.cancelStart = null;
        this.start();
      }, 0);
    }
  }

  /** Runs the loop unless it runs already. `running` is set before its first op runs. */
  private start(): void {
    this.cancelStart?.();
    this.cancelStart = null;
    if (this.running !== null) {
      return;
    }
    this.running = Promise.resolve()
      .then(async () => this.loop())
      .catch((error: unknown) => {
        this.deps.logger.error({ error: describeError(error) }, 'store writer loop failed');
      })
      .finally(() => {
        this.running = null;
        // Work queued after the loop's last check (a retryNow, a durable op) starts a new loop.
        const pending = this.queue.length + this.durables.length > 0;
        if (this.haltedWith === null && !this.outage.waiting() && pending) {
          this.start();
        }
        this.notifyDrain();
      });
  }

  private async loop(): Promise<void> {
    while (this.haltedWith === null) {
      const durable = this.durables.shift();
      if (durable !== undefined) {
        await this.runDurable(durable);
        // R20, AC54: one macrotask hop, so the durable caller resumes before a waiting op commits.
        await this.deps.clocks.yieldMacrotask();
        continue;
      }
      if (this.outage.waiting() || this.queue.length === 0 || !(await this.runBatch())) {
        break;
      }
    }
    const halted = this.haltedWith;
    if (halted !== null) {
      for (const entry of this.queue) {
        entry.settle({ ok: false, error: halted });
      }
      this.queue = [];
      this.queuedBytes = 0;
    }
  }

  private async runDurable(entry: Entry): Promise<void> {
    const outcome = await this.runner.run([entry.op]);
    this.settleRejections(outcome);
    if (outcome.committed.length > 0) {
      this.outage.durableCommitted();
      entry.settle(ok());
    } else if (outcome.retryable !== null) {
      // R20: a putDurable rejects at once and never joins the retry, but the disk refused a write.
      const { code, detail } = outcome.retryable;
      const message = `${code}: ${detail}`;
      this.outage.durableFailed(message);
      entry.settle(writeError(message));
    }
    this.entries.delete(entry.op);
  }

  /** One batch of up to 500 queued ops. False when it failed with a retryable error. */
  private async runBatch(): Promise<boolean> {
    const batch = this.queue.slice(0, BATCH_MAX);
    this.inFlight = new Set(batch);
    const outcome = await this.runner.run(batch.map((entry) => entry.op));
    this.inFlight = new Set();
    this.settleRejections(outcome);
    // R6: an op resolves only after its batch committed.
    for (const op of outcome.committed) {
      this.entries.get(op)?.settle(ok());
    }
    const done = new Set([...outcome.committed, ...outcome.rejected.map((r) => r.op)]);
    this.removeFromQueue(done);
    if (outcome.retryable === null) {
      this.outage.batchCommitted();
      return true;
    }
    const { code, detail } = outcome.retryable;
    const error = Object.assign(new Error(`${code}: ${detail}`), { code });
    // R13: every op of the failed attempt with an onFirstFailure settles now and stays queued.
    for (const entry of batch.filter((e) => !done.has(e.op))) {
      entry.fail(error);
    }
    this.outage.batchFailed(error.message, () => {
      this.start();
    });
    return false;
  }

  private settleRejections(outcome: BatchOutcome): void {
    for (const rejection of outcome.rejected) {
      this.refusedOps += 1;
      const { code, message } = rejection.error;
      this.entries.get(rejection.op)?.settle(writeError(`${code}: ${message}`));
    }
  }

  private removeFromQueue(done: ReadonlySet<SqlOp>): void {
    this.queue = this.queue.filter((entry) => {
      if (!done.has(entry.op)) {
        return true;
      }
      this.queuedBytes -= entry.op.bytes;
      this.entries.delete(entry.op);
      return false;
    });
  }
}

export const createWriter = (deps: WriterDeps): Writer => {
  const core = new WriterCore(deps);
  return {
    submit: async (op) => core.submit(op),
    submitDurable: async (op) => core.submitDurable(op),
    halt: (error) => {
      core.halt(error);
    },
    noteAppend: (succeeded, detail) => {
      if (succeeded) {
        core.appendSucceeded();
      } else {
        core.appendFailed(detail);
      }
    },
    state: () => core.state(),
    retryNow: async () => core.retryNow(),
    writableChecked: () => {
      core.writableChecked();
    },
    drain: async () => core.drain(),
  };
};
