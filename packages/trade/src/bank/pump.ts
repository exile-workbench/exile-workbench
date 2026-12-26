// The pump (R11, R14, R17, R29, R31): admits, queues and grants every identity's jobs, one pass at a time, one wake timer.
import type { Family } from '@exile-workbench/contracts';
import { admit, projectedWait, type AdmissionState } from './admission.ts';
import type { GrantCeiling } from './background-ceiling.ts';
import { BACKGROUND_OFF_RETRY_MS, MIN_PUMP_WAKE_MS, NO_ACCOUNT_RETRY_MS } from './constants.ts';
import { estimateWait } from './estimate.ts';
import type { FamilyLimiter } from './family-limiter.ts';
import { createQueue, rankOf, type Queue, type QueueJob } from './queue.ts';
import { refuse } from './refusal.ts';
import type { BankRequest, Cancel, Grant, MonotonicClock, TransportIdentityId } from './types.ts';
import type { Slot } from './window.ts';

/** A gate R12 or R13 set (Task 5's `GateSet`, taken structurally): `appliedMs` is the refusals' retryAfter. */
type PumpGate = {
  readonly identity: TransportIdentityId;
  readonly family: Family;
  readonly appliedMs: number;
  readonly gateUntilMs: number;
};

export type PumpDeps = {
  readonly mono: MonotonicClock;
  /** The limiter of this identity's family, `null` for `history` without an account (R9) or a family no one declared (S48 R23). */
  readonly limiterFor: (identity: TransportIdentityId, family: Family) => FamilyLimiter | null;
  /** The ceiling as `origin` may spend it (R16, R34). */
  readonly ceilingFor: (identity: TransportIdentityId, origin: string) => GrantCeiling;
  /** Saves the pass's state and returns the monotonic instant the save resolved or failed (R6, R22, R24). */
  readonly settle: (batch: readonly BankRequest[]) => Promise<number>;
  /** R31 at start, false when absent. */
  readonly backgroundEnabled?: boolean;
};

export type Pump = {
  /**
   * Admits (R15 to R17, R31) and queues the request; resolves with its grant, refusal or `stopped`. `onAdmitted`
   * (S21 R12) runs once, synchronously, when the request is admitted, with the wait admission projected for it.
   */
  enqueue: (
    req: BankRequest,
    signal: AbortSignal,
    onAdmitted?: (waitMs: number) => void,
  ) => Promise<Grant>;
  /** Evicts per R14 after a gate. */
  onGate: (gate: PumpGate) => void;
  /** R31: turning it off refuses every queued background job but the `ninja` family's `background-off`. */
  setBackgroundEnabled: (opts: { readonly enabled: boolean }) => void;
  /** Runs a pass now, after an observe that changed windows. */
  wake: () => void;
  /** R29: every queued, in-flight and later job answers `stopped`. */
  stop: () => void;
  queued: (identity: TransportIdentityId, family: Family) => number;
};

type Job = QueueJob & {
  readonly req: BankRequest;
  readonly limiter: FamilyLimiter;
  readonly answer: (grant: Grant) => void;
  readonly answered: () => boolean;
};

type Held = { readonly job: Job; readonly slots: readonly Slot[] };

const STOPPED: Grant = { kind: 'stopped' } as const;

type Outcome = 'aborted' | 'stopped' | 'late' | 'granted';

/** R31: poe.ninja is not GGG and its prices are asked at `background`, so the switch never holds the `ninja` family (S8 Q3). */
const isUnderSwitch = (req: BankRequest): boolean =>
  req.priority === 'background' && req.family !== 'ninja';

const isBackgroundSearch = (req: BankRequest): boolean =>
  req.priority === 'background' && req.family === 'search';

// The job's wait for `count` grants from `gateUntilMs` on (R17, R18).
const projected = (job: Job, at: { count: number; gateUntilMs: number }, nowMs: number): number =>
  estimateWait(job.limiter.windows, {
    priority: job.req.priority,
    foreignBurns: job.limiter.foreignBurns,
    count: at.count,
    gateLeftMs: Math.max(0, at.gateUntilMs - nowMs),
    nowMs,
  });

const makeJob = (
  seq: number,
  req: BankRequest,
  limiter: FamilyLimiter,
): { readonly job: Omit<Job, 'deadline' | 'signal'>; readonly promise: Promise<Grant> } => {
  const once = { done: false };
  const { promise, resolve } = Promise.withResolvers<Grant>();
  const job = {
    rank: rankOf(req.priority),
    seq,
    family: req.family,
    req,
    limiter,
    answer: (grant: Grant): void => {
      if (!once.done) {
        once.done = true;
        resolve(grant);
      }
    },
    answered: () => once.done,
  };
  return { job, promise };
};

/** The pump's state: one queue per identity, the pass in flight, one wake timer. */
class PumpEngine {
  readonly #deps: PumpDeps;
  readonly #queues = new Map<TransportIdentityId, Queue<Job>>();
  readonly #inFlight = new Set<Job>();
  readonly #abortedInFlight = new Set<Job>();
  #stopped = false;
  #passRunning = false;
  #passScheduled = false;
  #background: boolean;
  #seq = 0;
  #cancelTimer: Cancel | null = null;

  constructor(deps: PumpDeps) {
    this.#deps = deps;
    this.#background = deps.backgroundEnabled ?? false;
  }

  async enqueue(
    req: BankRequest,
    signal: AbortSignal,
    onAdmitted?: (waitMs: number) => void,
  ): Promise<Grant> {
    if (this.#stopped || signal.aborted) {
      return STOPPED;
    }
    if (isUnderSwitch(req) && !this.#background) {
      return refuse('background-off', BACKGROUND_OFF_RETRY_MS);
    }
    const limiter = this.#deps.limiterFor(req.identity, req.family);
    if (limiter === null) {
      return refuse('no-account', NO_ACCOUNT_RETRY_MS);
    }
    const queue = this.queueFor(req.identity);
    this.#seq += 1;
    const made = makeJob(this.#seq, req, limiter);
    const state: AdmissionState = {
      windows: limiter.windows,
      foreignBurns: limiter.foreignBurns,
      gateUntilMs: limiter.gateUntil,
      aheadCount: queue.ahead({ ...made.job, deadline: null, signal }).length,
      ceiling: this.#deps.ceilingFor(req.identity, req.origin),
    };
    const nowMs = this.#deps.mono.now();
    const verdict = admit(req, state, nowMs);
    if (verdict.kind === 'refused') {
      return verdict;
    }
    const job: Job = { ...made.job, deadline: verdict.deadline, signal };
    queue.push(job);
    const onAbort = (): void => {
      this.#onAbort(job);
    };
    signal.addEventListener('abort', onAbort, { once: true });
    // S21 R12: the same projection admission read, before any pass can grant it.
    onAdmitted?.(projectedWait(req, state, nowMs));
    this.#schedulePass();
    const grant = await made.promise;
    // A listener left on an answered job keeps its signal (an AbortSignal.any of the daemon's stop) alive (D-172a).
    signal.removeEventListener('abort', onAbort);
    return grant;
  }

  // R11: one pass a microtask later, so every request enqueued in this tick shares it.
  #schedulePass(): void {
    if (this.#passScheduled) {
      return;
    }
    this.#passScheduled = true;
    queueMicrotask(() => {
      this.#passScheduled = false;
      this.runPass();
    });
  }

  // R14: background always, a click or agent job when its projected wait now passes its deadline.
  onGate(gate: PumpGate): void {
    if (this.#stopped) {
      return;
    }
    const queue = this.queueFor(gate.identity);
    const nowMs = this.#deps.mono.now();
    // The gate in force: a longer gate kept by extend-only outlasts this answer's applied gate.
    const evicted = refuse('evicted', Math.max(gate.appliedMs, gate.gateUntilMs - nowMs));
    // Background first, so a click or agent projection no longer counts it (AC24).
    const background = queue.evictWhere(
      (j) => j.family === gate.family && j.req.priority === 'background',
    );
    const late = new Set(
      queue.serveOrder().filter((job) => {
        if (job.family !== gate.family || job.deadline === null) {
          return false;
        }
        const gateUntilMs = Math.max(gate.gateUntilMs, job.limiter.gateUntil);
        const count = queue.ahead(job).length + 1;
        return nowMs + projected(job, { count, gateUntilMs }, nowMs) > job.deadline;
      }),
    );
    for (const job of [...background, ...queue.evictWhere((j) => late.has(j))]) {
      job.answer(evicted);
    }
    this.#arm();
  }

  setBackgroundEnabled(opts: { readonly enabled: boolean }): void {
    this.#background = opts.enabled;
    if (opts.enabled) {
      return;
    }
    const off = refuse('background-off', BACKGROUND_OFF_RETRY_MS);
    for (const queue of this.#queues.values()) {
      for (const job of queue.evictWhere((j) => isUnderSwitch(j.req))) {
        job.answer(off);
      }
    }
    this.#arm();
  }

  stop(): void {
    this.#stopped = true;
    this.#clearTimer();
    for (const queue of this.#queues.values()) {
      for (const job of queue.evictWhere(() => true)) {
        job.answer(STOPPED);
      }
    }
    for (const job of this.#inFlight) {
      job.answer(STOPPED);
    }
  }

  queueFor(identity: TransportIdentityId): Queue<Job> {
    const known = this.#queues.get(identity);
    if (known !== undefined) {
      return known;
    }
    const made = createQueue<Job>();
    this.#queues.set(identity, made);
    return made;
  }

  // R11: every queued job whose family has capacity, in serve order, then one save for the pass.
  runPass(): void {
    if (this.#stopped || this.#passRunning) {
      return;
    }
    this.#clearTimer();
    const batch: Held[] = [];
    for (const queue of this.#queues.values()) {
      for (const job of queue.serveOrder()) {
        const held = this.#consider(queue, job);
        if (held !== null) {
          batch.push(held);
          this.#inFlight.add(held.job);
        }
      }
    }
    if (batch.length === 0) {
      this.#arm();
      return;
    }
    this.#passRunning = true;
    // A save that rejects breaks the port's contract: it counts as failed now, so the pass never hangs (R24).
    void this.#deps.settle(batch.map((h) => h.job.req)).then(
      (resolvedAt) => {
        this.#resolvePass(batch, resolvedAt);
      },
      () => {
        this.#resolvePass(batch, this.#deps.mono.now());
      },
    );
  }

  // One queued job in a pass: refused at its deadline (R17) or the ceiling (R16), held when its family has capacity.
  #consider(queue: Queue<Job>, job: Job): Held | null {
    const nowMs = this.#deps.mono.now();
    if (job.deadline !== null && nowMs >= job.deadline) {
      const wait = this.#waitOf(job, nowMs);
      queue.remove(job);
      job.answer(refuse('wait-bound', wait));
      return null;
    }
    if (!job.limiter.canGrant(job.req.priority, nowMs)) {
      return null;
    }
    const { identity, origin } = job.req;
    const ceiling = isBackgroundSearch(job.req) ? this.#deps.ceilingFor(identity, origin) : null;
    if (ceiling !== null && !ceiling.canGrant(nowMs)) {
      queue.remove(job);
      job.answer(refuse('background-ceiling', ceiling.retryAfterMs(nowMs)));
      return null;
    }
    queue.remove(job);
    ceiling?.record(nowMs);
    return { job, slots: job.limiter.hold() };
  }

  #outcomeOf(job: Job, resolvedAt: number): Outcome {
    if (this.#abortedInFlight.delete(job)) {
      return 'aborted';
    }
    if (job.answered()) {
      return 'stopped';
    }
    return job.deadline !== null && resolvedAt > job.deadline ? 'late' : 'granted';
  }

  // The pass's save resolved at `resolvedAt`: stamp, free or refuse each held job (R6, R17, R29).
  #resolvePass(batch: readonly Held[], resolvedAt: number): void {
    this.#passRunning = false;
    for (const { job, slots } of batch) {
      this.#inFlight.delete(job);
      switch (this.#outcomeOf(job, resolvedAt)) {
        case 'aborted':
          job.limiter.free(slots);
          break;
        case 'stopped':
          // Stopped in flight: the saved state already counts the slot, it stays spent.
          job.limiter.settle(slots, resolvedAt);
          break;
        case 'late':
          job.limiter.free(slots);
          job.answer(refuse('wait-bound', this.#waitOf(job, resolvedAt)));
          break;
        case 'granted':
          job.limiter.settle(slots, resolvedAt);
          job.limiter.recordSpend(job.req.origin, resolvedAt);
          job.answer({ kind: 'granted' });
          break;
      }
    }
    this.runPass();
  }

  #onAbort(job: Job): void {
    if (job.answered()) {
      return;
    }
    if (this.queueFor(job.req.identity).remove(job)) {
      job.answer(STOPPED);
      this.#arm();
    } else if (this.#inFlight.has(job)) {
      this.#abortedInFlight.add(job);
      job.answer(STOPPED);
    }
  }

  // Its current estimate: the queue ahead of it plus itself (R17).
  #waitOf(job: Job, nowMs: number): number {
    const count = this.queueFor(job.req.identity).ahead(job).length + 1;
    return projected(job, { count, gateUntilMs: job.limiter.gateUntil }, nowMs);
  }

  #clearTimer(): void {
    this.#cancelTimer?.();
    this.#cancelTimer = null;
  }

  // The wake: the earliest queued estimate or deadline, at least 1 ms (timer table).
  #arm(): void {
    this.#clearTimer();
    if (this.#stopped || this.#passRunning) {
      return;
    }
    const nowMs = this.#deps.mono.now();
    let next: number | null = null;
    for (const queue of this.#queues.values()) {
      for (const job of queue.serveOrder()) {
        const wait = projected(job, { count: 1, gateUntilMs: job.limiter.gateUntil }, nowMs);
        const untilDeadline = job.deadline === null ? wait : job.deadline - nowMs;
        next = Math.min(next ?? wait, wait, untilDeadline);
      }
    }
    if (next !== null) {
      this.#cancelTimer = this.#deps.mono.setTimer(Math.max(MIN_PUMP_WAKE_MS, next), () => {
        this.#cancelTimer = null;
        this.runPass();
      });
    }
  }
}

export const createPump = (deps: PumpDeps): Pump => {
  const engine = new PumpEngine(deps);
  return {
    enqueue: async (req, signal, onAdmitted) => await engine.enqueue(req, signal, onAdmitted),
    onGate: (gate) => {
      engine.onGate(gate);
    },
    setBackgroundEnabled: (opts) => {
      engine.setBackgroundEnabled(opts);
    },
    wake: () => {
      engine.runPass();
    },
    stop: () => {
      engine.stop();
    },
    queued: (identity, family) =>
      engine
        .queueFor(identity)
        .serveOrder()
        .filter((j) => j.family === family).length,
  };
};
