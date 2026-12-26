// The heavy-read pool (S9 R18-R22, R34), an Object Pool over a WorkerPort: at most two workers behind a 64-call FIFO queue, every wait on the injected monotonic clock.
import type { Result } from '@exile-workbench/contracts';
import type { StoreClocks, StoreLogger } from '../deps.ts';
import type { HeavyReadError } from '../errors.ts';
import type { ReadAnswer, ReadRequest, WorkerHandle, WorkerPort } from './protocol.ts';
import type { ReadOpts, Reads } from './types.ts';

// S9 R18-R22 bounds.
const QUEUE_MAX = 64;
const IDLE_EXIT_MS = 15_000;
const CRASH_WINDOW_MS = 60_000;
const CRASH_LIMIT = 3;
const RETIRED_MAX = 2;
const DRAIN_MS = 2_000;
// After the drain, how long stop waits for terminated workers to exit; one that ignores terminate (AC49) is left behind.
const EXIT_WAIT_MS = 1_000;
const DEFAULT_DEADLINE_MS = 10_000;
const LONG_READ_MS = 1000;

/** The pool's reads plus its lifecycle: `workers()` counts live and retired workers not yet exited. */
export type ReadPool = Reads & {
  readonly stop: () => Promise<void>;
  readonly workers: () => number;
};

type ReadPoolOptions = {
  readonly port: WorkerPort;
  readonly size?: 1 | 2;
  readonly clocks: StoreClocks;
  readonly logger: StoreLogger;
  /** A worker answer timed over 1000 ms on the worker's own clock (R21). */
  readonly onLongRead: (name: string, ms: number) => void;
};

type ReadResult = Result<unknown, HeavyReadError>;

type Call = { readonly name: string; readonly params: unknown; readonly opts: ReadOpts };

const noop = (): void => undefined;

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const fail = (code: HeavyReadError['code'], detail: string): Result<never, HeavyReadError> => ({
  ok: false,
  error: { code, detail },
});

/** One call: answered exactly once, its deadline timer and abort listener dropped with the answer. */
class Job {
  public readonly id: number;
  public readonly name: string;
  public readonly params: unknown;
  public slot: Slot | null = null;
  private done = false;
  private readonly resolve: (result: ReadResult) => void;
  private cancelDeadline: () => void = noop;
  private offAbort: () => void = noop;

  public constructor(id: number, call: Call, resolve: (result: ReadResult) => void) {
    this.id = id;
    this.name = call.name;
    this.params = call.params;
    this.resolve = resolve;
  }

  public get isDone(): boolean {
    return this.done;
  }

  public attach(slot: Slot): void {
    this.slot = slot;
  }

  public arm(cancelDeadline: () => void, offAbort: () => void): void {
    this.cancelDeadline = cancelDeadline;
    this.offAbort = offAbort;
  }

  public settle(result: ReadResult): void {
    if (this.done) {
      return;
    }
    this.done = true;
    this.slot = null;
    this.cancelDeadline();
    this.offAbort();
    this.resolve(result);
  }
}

/** One worker: live (idle or running one job), retired (terminated, not yet exited) or gone. */
class Slot {
  public readonly handle: WorkerHandle;
  public state: 'live' | 'retired' | 'gone' = 'live';
  public job: Job | null = null;
  private cancelIdle: () => void = noop;

  public constructor(handle: WorkerHandle) {
    this.handle = handle;
  }

  public take(job: Job): void {
    this.stopIdle();
    this.job = job;
    job.attach(this);
  }

  /** Detaches and answers the running job, if any. */
  public release(result: ReadResult | null): Job | null {
    const job = this.job;
    this.job = null;
    if (job !== null && result !== null) {
      job.settle(result);
    }
    return job;
  }

  public idle(clocks: StoreClocks, onIdle: () => void): void {
    this.cancelIdle = clocks.setTimeout(onIdle, IDLE_EXIT_MS);
  }

  /** A worker that ignores terminate stays retired and counts toward RETIRED_MAX (AC49). */
  public retire(): void {
    this.stopIdle();
    this.job = null;
    this.state = 'retired';
    this.handle.terminate();
  }

  public gone(): void {
    this.stopIdle();
    this.state = 'gone';
  }

  private stopIdle(): void {
    this.cancelIdle();
    this.cancelIdle = noop;
  }
}

class PoolCore {
  private readonly opts: ReadPoolOptions;
  private readonly size: number;
  private readonly queue: Job[] = [];
  private readonly slots: Slot[] = [];
  private readonly failures: number[] = [];
  private nextId = 1;
  private mode: 'open' | 'crashed' | 'closing' = 'open';
  private drain: { readonly resolve: () => void; readonly cancel: () => void } | null = null;
  private stopping: Promise<void> | null = null;
  /** Set while `stop` waits for the terminated workers' exit. */
  private exitWait: (() => void) | null = null;

  public constructor(opts: ReadPoolOptions) {
    this.opts = opts;
    this.size = opts.size ?? 1;
  }

  public workers(): number {
    return this.slots.length;
  }

  public async run(call: Call): Promise<ReadResult> {
    const refused = this.refusal(call.name, call.opts);
    if (refused !== null) {
      return Promise.resolve(refused);
    }
    return new Promise<ReadResult>((resolve) => {
      this.enqueue(new Job(this.nextId, call, resolve), call.opts);
      this.nextId += 1;
    });
  }

  public async stop(): Promise<void> {
    this.stopping ??= new Promise<void>((resolve) => {
      this.mode = 'closing';
      for (const job of this.queue.splice(0)) {
        job.settle(fail('store.read', `heavy read ${job.name}: read pool closed`));
      }
      const cancel = this.opts.clocks.setTimeout(() => {
        this.finishStop();
      }, DRAIN_MS);
      this.drain = { resolve, cancel };
      this.checkDrained();
    });
    return this.stopping;
  }

  private refusal(name: string, opts: ReadOpts): ReadResult | null {
    if (this.mode === 'closing') {
      return fail('store.read', `heavy read ${name}: read pool closed`);
    }
    if (this.mode === 'crashed') {
      return fail('store.read', `heavy read ${name}: read pool stopped`);
    }
    if (opts.signal?.aborted === true) {
      return fail('store.read_aborted', `heavy read ${name} aborted`);
    }
    if (this.countOf('retired') >= RETIRED_MAX) {
      return fail(
        'store.read_busy',
        `heavy read ${name}: two retired read workers have not exited`,
      );
    }
    if (this.queue.length >= QUEUE_MAX) {
      return fail('store.read_busy', `heavy read ${name}: ${String(QUEUE_MAX)} reads waiting`);
    }
    return null;
  }

  private enqueue(job: Job, opts: ReadOpts): void {
    const deadlineMs = opts.deadlineMs ?? DEFAULT_DEADLINE_MS;
    const cancelDeadline = this.opts.clocks.setTimeout(() => {
      const detail = `heavy read ${job.name} passed its deadline of ${String(deadlineMs)} ms`;
      this.cancelJob(job, fail('store.read_timeout', detail));
    }, deadlineMs);
    const signal = opts.signal;
    const onAbort = (): void => {
      this.cancelJob(job, fail('store.read_aborted', `heavy read ${job.name} aborted`));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    job.arm(cancelDeadline, () => {
      signal?.removeEventListener('abort', onAbort);
    });
    this.queue.push(job);
    this.pump();
  }

  /** A queued job leaves the queue, a running one retires its worker (R19). */
  private cancelJob(job: Job, error: ReadResult): void {
    if (job.isDone) {
      return;
    }
    const index = this.queue.indexOf(job);
    if (index >= 0) {
      this.queue.splice(index, 1);
    }
    const slot = job.slot;
    job.settle(error);
    if (slot !== null) {
      slot.retire();
      this.pump();
      this.checkDrained();
    }
  }

  private pump(): void {
    for (let job = this.queue[0]; job !== undefined && this.mode === 'open'; job = this.queue[0]) {
      let slot: Slot | null;
      try {
        slot = this.freeSlot();
      } catch (error) {
        this.queue.shift();
        job.settle(
          fail(
            'store.read',
            `heavy read ${job.name}: read worker did not start: ${messageOf(error)}`,
          ),
        );
        this.noteFailure();
        continue;
      }
      if (slot === null) {
        return;
      }
      this.queue.shift();
      this.dispatch(slot, job);
    }
  }

  private freeSlot(): Slot | null {
    const idle = this.slots.find((slot) => slot.state === 'live' && slot.job === null);
    if (idle !== undefined) {
      return idle;
    }
    // R19 for every size: each live worker may still retire, so live plus retired stays within RETIRED_MAX.
    const live = this.countOf('live');
    if (live >= this.size || live + this.countOf('retired') >= RETIRED_MAX) {
      return null;
    }
    const slot = new Slot(this.opts.port.spawn());
    this.slots.push(slot);
    slot.handle.onAnswer((answer) => {
      this.answered(slot, answer);
    });
    slot.handle.onExit((code) => {
      this.exited(slot, code);
    });
    return slot;
  }

  private dispatch(slot: Slot, job: Job): void {
    slot.take(job);
    const req: ReadRequest = { id: job.id, name: job.name, params: job.params };
    try {
      slot.handle.post(req);
    } catch (error) {
      slot.release(fail('store.read', `heavy read ${job.name}: ${messageOf(error)}`));
      this.toIdle(slot);
    }
  }

  private answered(slot: Slot, answer: ReadAnswer): void {
    // A retired worker's late answer, or one for another id, reaches no caller (R19).
    if (slot.state !== 'live' || slot.job?.id !== answer.id) {
      return;
    }
    const name = slot.job.name;
    if (answer.ms > LONG_READ_MS) {
      this.opts.logger.warn({ query: name, ms: answer.ms }, 'store long read');
      this.opts.onLongRead(name, answer.ms);
    }
    slot.release(
      answer.ok ? { ok: true, value: answer.value } : fail('store.read', answer.message),
    );
    this.toIdle(slot);
  }

  private toIdle(slot: Slot): void {
    slot.idle(this.opts.clocks, () => {
      if (slot.state === 'live' && slot.job === null) {
        slot.retire();
      }
    });
    this.pump();
    this.checkDrained();
  }

  private exited(slot: Slot, code: number): void {
    const index = this.slots.indexOf(slot);
    if (index >= 0) {
      this.slots.splice(index, 1);
    }
    if (this.slots.length === 0) {
      this.exitWait?.();
    }
    const wasLive = slot.state === 'live';
    const job = slot.job;
    slot.release(
      job === null
        ? null
        : fail(
            'store.read',
            `heavy read ${job.name}: read worker exited with code ${String(code)}`,
          ),
    );
    slot.gone();
    if (wasLive && this.mode === 'open') {
      this.noteFailure();
    }
    this.pump();
    this.checkDrained();
  }

  private noteFailure(): void {
    const now = this.opts.clocks.monoMs();
    this.failures.push(now);
    for (let first = this.failures[0]; first !== undefined; first = this.failures[0]) {
      if (now - first <= CRASH_WINDOW_MS) {
        break;
      }
      this.failures.shift();
    }
    if (this.failures.length >= CRASH_LIMIT) {
      this.crash();
    }
  }

  private crash(): void {
    this.mode = 'crashed';
    this.opts.logger.error(
      { failures: CRASH_LIMIT, windowMs: CRASH_WINDOW_MS },
      'store read pool stopped',
    );
    for (const job of this.queue.splice(0)) {
      job.settle(fail('store.read', `heavy read ${job.name}: read pool stopped`));
    }
    this.endAll('read pool stopped');
  }

  private endAll(why: string): void {
    for (const slot of [...this.slots]) {
      const name = slot.job?.name ?? '';
      slot.release(fail('store.read', `heavy read ${name}: ${why}`));
      if (slot.state === 'live') {
        slot.retire();
      }
    }
  }

  private checkDrained(): void {
    if (this.mode === 'closing' && this.slots.every((slot) => slot.job === null)) {
      this.finishStop();
    }
  }

  private finishStop(): void {
    const drain = this.drain;
    if (drain === null) {
      return;
    }
    this.drain = null;
    drain.cancel();
    this.endAll('read pool closed');
    if (this.slots.length === 0) {
      drain.resolve();
      return;
    }
    // A worker alive at the store's last close keeps its connection open, and the WAL file stays.
    let cancelWait = noop;
    const done = (): void => {
      if (this.exitWait === done) {
        this.exitWait = null;
        cancelWait();
        drain.resolve();
      }
    };
    this.exitWait = done;
    cancelWait = this.opts.clocks.setTimeout(done, EXIT_WAIT_MS);
  }

  private countOf(state: Slot['state']): number {
    return this.slots.filter((slot) => slot.state === state).length;
  }
}

/** Starts no worker until the first read. `stop()` refuses new calls, drains 2000 ms, then terminates every worker and waits up to 1000 ms for their exit. */
export const createReadPool = (opts: ReadPoolOptions): ReadPool => {
  const core = new PoolCore(opts);
  return {
    run: async (name, params, callOpts = {}) => core.run({ name, params, opts: callOpts }),
    stop: async () => core.stop(),
    workers: () => core.workers(),
  };
};
