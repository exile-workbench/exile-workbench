// The one background job abstraction (ADR-0003 "Background work", S8 R27, S10 R13-R19): a state machine over an injected monotonic clock, for in-process ticks and child runs.
import type { Game, ProgressLine, WorkerStatus } from '@exile-workbench/contracts';
import type { LineReaderDeps } from './child-lines.ts';
import {
  ChildRunFlow,
  closedOnlyRefusal,
  readJobStart,
  type JobHistoryPort,
  type JobStatePort,
} from './child-job.ts';
import type { ChildCommand, Spawn } from './child.ts';
import type { Cancel as ClockCancel, MonotonicClock as Clock } from './clock.ts';
import { formatStandDown, STAND_DOWN_KEY } from './durable.ts';
import type { StoppedBy, Trigger } from './run-record.ts';
import {
  failuresAfter,
  firstWakeMs,
  jitteredMs,
  nextBaseMs,
  presenceAllows,
  STAND_DOWN_AFTER_FAILURES,
  type PresencePolicy,
  type PresenceState,
  type TickOutcome,
} from './schedule.ts';

/** The barrel's names for `clock.ts` (the file breaks the child runner's cycle). */
export type Cancel = ClockCancel;
export type MonotonicClock = Clock;

/** The M1 row: the registry adds `kind` and `progress` (Task 15). */
export type JobStatus = Omit<WorkerStatus, 'kind' | 'progress'>;

export type JobKind = 'in-process' | 'child';

/** M1's job spec (S8 R27): ninja's, which passes no `kind`. */
export type M1JobSpec = {
  readonly name: string;
  readonly game: Game | null;
  readonly intervalMs: number;
  readonly ceilingMs: number;
  /** A fraction: 0.3 = ±30 %. */
  readonly jitter: number;
  readonly standDownMs: number;
  readonly degradedAfterMs: number;
  readonly presence: { readonly policy: PresencePolicy; readonly unknown: 'run' | 'pause' };
  readonly enabled: () => boolean;
  /** `trigger`: what started the tick. The engine always hands it (S29 R8, the user's Run now). */
  readonly tick: (signal: AbortSignal, trigger?: Trigger) => Promise<TickOutcome>;
  /** The job's own warning for its status row, null = none; absent = never (review W3, amendment 11.12.2026). */
  readonly warning?: () => string | null;
};

/** `kind` optional: M1's spec (ninja, `job.test.ts`) reads as in-process. */
export type InProcessSpec = M1JobSpec & { readonly kind?: 'in-process' };

export type ChildSpec = Omit<M1JobSpec, 'tick'> & {
  readonly kind: 'child';
  readonly command: ChildCommand;
  readonly gatedRetryMs: number;
  readonly warmUpMs: number;
};

export type JobSpec = InProcessSpec | ChildSpec;

type RefusedWhy = 'disabled' | 'standing-down' | 'gated' | 'game-running' | 'stopping';

export type RunRequest =
  | { readonly kind: 'started' }
  | { readonly kind: 'running' }
  | { readonly kind: 'refused'; readonly why: RefusedWhy };

type JobLog = LineReaderDeps['log'];

export type JobDeps = {
  readonly clock: MonotonicClock;
  /** Epoch ms: status stamps, row stamps and the define reads (R25); every wait runs on `clock`. */
  readonly wallMs: () => number;
  /** Uniform in [0, 1). */
  readonly rng: () => number;
  /** Absent = `unknown`. An `ignore` job never reads it. */
  readonly presence?: () => PresenceState;
  /** Absent = no durable stand-down (M1). */
  readonly state?: JobStatePort;
  /** Read and written by child jobs only (E-S10-4). */
  readonly history?: JobHistoryPort;
  readonly log?: JobLog;
  /** What a stop aborts the tick's signal with; absent = the signal's own default reason. */
  readonly stopReason?: Error;
};

export type ChildJobDeps = JobDeps & {
  readonly spawn: Spawn;
  /** The resolved exe (R5). */
  readonly exe: string;
  readonly history: JobHistoryPort;
  readonly log: JobLog;
};

type JobCore = {
  readonly kind: JobKind;
  readonly start: () => void;
  readonly runNow: (o: { readonly force: boolean }) => Promise<TickOutcome>;
  readonly request: (o: { readonly force: boolean }) => RunRequest;
  readonly cancel: () => boolean;
  readonly progress: () => ProgressLine | null;
  readonly status: () => JobStatus;
};

/** S10's job: `stop` settles once the run's row is written, at most 3,000 ms close plus 2,000 ms row (R14). */
export type M2Job = JobCore & { readonly stop: () => Promise<void> };

/** M1's facade, held by ninja until step 19c: `stop` starts the engine's stop and answers nothing. */
export type Job = JobCore & { readonly stop: () => void };

type Tick = { readonly promise: Promise<TickOutcome>; readonly abort: AbortController };

type ChildPart = { readonly spec: ChildSpec; readonly deps: ChildJobDeps };

const STARTED: RunRequest = { kind: 'started' } as const;
const RUNNING: RunRequest = { kind: 'running' } as const;
const refused = (why: RefusedWhy): RunRequest => ({ kind: 'refused', why });

/** One job's state: the armed wake and its trigger, the run in flight, the back-off base, the failure run and the stand-down. */
class JobEngine {
  readonly #spec: JobSpec;
  readonly #deps: JobDeps;
  readonly #child: ChildPart | null;
  #started = false;
  #stop: Promise<void> | null = null;
  #startedAt: number;
  #cancel: Cancel | null = null;
  #dueAt: number | null = null;
  #trigger: Trigger = 'schedule';
  readonly #firstWake: { readonly ms: number; readonly trigger: Trigger } | null;
  #tick: Tick | null = null;
  #run: ChildRunFlow | null = null;
  #baseMs: number;
  #failures = 0;
  #standDownUntil: number | null = null;
  #lastTickAt: number | null = null;
  #lastOutcome: TickOutcome | null = null;
  #changedAt: number | null = null;

  constructor(spec: JobSpec, deps: JobDeps, child: ChildPart | null) {
    this.#spec = spec;
    this.#deps = deps;
    this.#child = child;
    this.#startedAt = deps.clock.now();
    this.#baseMs = spec.intervalMs;
    const start = readJobStart({
      name: spec.name,
      nowWallMs: deps.wallMs(),
      spec,
      state: deps.state,
      child: child === null ? null : { history: child.deps.history, warmUpMs: child.spec.warmUpMs },
      log: deps.log,
    });
    const held = start.standDown;
    this.#standDownUntil = held === null ? null : this.#startedAt + held.remainingMs;
    this.#failures = held?.failures ?? 0;
    this.#firstWake = start.child?.firstWake ?? null;
    const age = start.child?.ageMs ?? null;
    this.#changedAt = age === null ? null : this.#startedAt - age;
  }
  get kind(): JobKind {
    return this.#spec.kind ?? 'in-process';
  }

  start(): void {
    if (this.#started) {
      return;
    }
    this.#started = true;
    this.#stop = null;
    const now = this.#deps.clock.now();
    this.#startedAt = now;
    const first = this.#firstWake ?? {
      ms: firstWakeMs({ intervalMs: this.#spec.intervalMs, rng: this.#deps.rng }),
      trigger: 'schedule',
    };
    // A restored stand-down holds the first wake too (R15).
    const held = this.#standDownUntil === null ? 0 : this.#standDownUntil - now;
    this.arm(Math.max(first.ms, held), first.trigger);
  }

  // R14: the in-process tick is dropped at once, a child is killed and its row written within 3,000 + 2,000 ms.
  async stop(): Promise<void> {
    // Every stop drops the in-process tick, one a runNow started after an earlier stop included (M1).
    this.#tick?.abort.abort(this.#deps.stopReason);
    this.#tick = null;
    if (this.#stop !== null) {
      return this.#stop;
    }
    this.#started = false;
    this.disarm();
    this.#stop = this.#run === null ? Promise.resolve() : this.#run.shutdown();
    return this.#stop;
  }

  async runNow(o: { readonly force: boolean }): Promise<TickOutcome> {
    const busy = this.#tick?.promise ?? this.#run?.flow;
    if (busy !== undefined) {
      return busy;
    }
    if (!o.force && (this.#standDownUntil !== null || !this.gateOpen())) {
      return 'yielded';
    }
    // A stopped child starts no run (R14), and E-S10-6: no force runs a closed-only child while the game runs or presence is unknown.
    if (this.#child !== null && (this.#stop !== null || this.closedOnlyRefusal() !== null)) {
      return 'yielded';
    }
    return this.startRun('run-now');
  }

  // R17: answers at once, never waits for the run.
  request(o: { readonly force: boolean }): RunRequest {
    if (this.#tick !== null || this.#run !== null) {
      return RUNNING;
    }
    if (this.#stop !== null) {
      return refused('stopping');
    }
    if (!o.force && !this.#spec.enabled()) {
      return refused('disabled');
    }
    if (!o.force && this.#standDownUntil !== null) {
      return refused('standing-down');
    }
    const closedOnly = this.closedOnlyRefusal();
    if (closedOnly !== null) {
      return refused(closedOnly);
    }
    if (!o.force && !this.presenceOpen()) {
      return refused('gated');
    }
    // A request reaches the tick or the spawn synchronously: its promise is the run's, kept in #tick or #run.
    this.startRun('run-now').catch(() => undefined);
    return STARTED;
  }

  cancel(): boolean {
    return this.#run?.cancel() ?? false;
  }

  progress(): ProgressLine | null {
    return this.#run?.progress() ?? null;
  }

  status(): JobStatus {
    const now = this.#deps.clock.now();
    const wall = this.#deps.wallMs();
    const warning = this.#spec.warning?.() ?? null;
    const toWall = (mono: number | null): number | null =>
      mono === null ? null : Math.round(wall - now + mono);
    return {
      name: this.#spec.name,
      game: this.#spec.game,
      enabled: this.#spec.enabled(),
      lastTick: toWall(this.#lastTickAt),
      nextTick: toWall(this.#dueAt),
      lastOutcome: this.#lastOutcome,
      consecutiveFailures: this.#failures,
      standDownUntilMs: toWall(this.#standDownUntil),
      degraded: this.#started && this.#spec.enabled() && this.overdue(now),
      ...(warning === null ? {} : { warning }),
    };
  }

  // M1 (in-process): no tick within the bound. R18 (child): no `changed` run within it, the seeded age reaching it included.
  private overdue(now: number): boolean {
    const bound = this.#spec.degradedAfterMs;
    if (this.#child === null) {
      return now - (this.#lastTickAt ?? this.#startedAt) > bound;
    }
    return now - (this.#changedAt ?? this.#startedAt) >= bound;
  }

  private presence(): PresenceState {
    return this.#deps.presence?.() ?? 'unknown';
  }

  private presenceOpen(): boolean {
    return presenceAllows({
      policy: this.#spec.presence.policy,
      unknown: this.#spec.presence.unknown,
      read: () => this.presence(),
    });
  }

  private gateOpen(): boolean {
    return this.#spec.enabled() && this.presenceOpen();
  }

  private closedOnlyRefusal(): 'game-running' | 'gated' | null {
    return closedOnlyRefusal(this.#spec.presence.policy, () => this.presence());
  }
  private nextWaitMs(): number {
    return jitteredMs({ baseMs: this.#baseMs, jitter: this.#spec.jitter, rng: this.#deps.rng });
  }

  private disarm(): void {
    this.#cancel?.();
    this.#cancel = null;
    this.#dueAt = null;
  }

  private arm(ms: number, trigger: Trigger): void {
    this.disarm();
    this.#trigger = trigger;
    this.#dueAt = this.#deps.clock.now() + ms;
    this.#cancel = this.#deps.clock.setTimer(ms, () => {
      this.onWake();
    });
  }

  // R13: a child keeps its trigger and retries after gatedRetryMs; an in-process job waits its next interval (M1).
  private armGated(trigger: Trigger): void {
    if (this.#child === null) {
      this.arm(this.nextWaitMs(), 'schedule');
    } else {
      this.arm(this.#child.spec.gatedRetryMs, trigger);
    }
  }

  private onWake(): void {
    this.#cancel = null;
    this.#dueAt = null;
    const until = this.#standDownUntil;
    if (until !== null) {
      const left = until - this.#deps.clock.now();
      // The stand-down joins the wake gate (R15): a restored one holds every wake until its end.
      if (left > 0) {
        this.arm(left, this.#trigger);
        return;
      }
      this.endStandDown();
    }
    // A lingering child (Task 12) blocks a second spawn beside it.
    if (this.#run !== null || !this.gateOpen()) {
      this.armGated(this.#trigger);
      return;
    }
    this.startRun(this.#trigger).catch(() => undefined);
  }

  private endStandDown(): void {
    this.#standDownUntil = null;
    this.#failures = 0;
    this.#deps.state?.put(this.#spec.name, STAND_DOWN_KEY, 'null');
  }

  // One run at a time: the schedule, runNow and request share this gate.
  private async startRun(trigger: Trigger): Promise<TickOutcome> {
    this.disarm();
    if (this.#child === null) {
      return this.startTick(trigger).promise;
    }
    return this.startChild(this.#child, trigger).flow;
  }

  private startTick(trigger: Trigger): Tick {
    const abort = new AbortController();
    const promise = this.runTick(abort, trigger);
    this.#tick = { promise, abort };
    return this.#tick;
  }

  private async runTick(abort: AbortController, trigger: Trigger): Promise<TickOutcome> {
    let outcome: TickOutcome;
    try {
      // Deferred one microtask: #tick is set before a tick that throws synchronously settles.
      outcome = await Promise.resolve().then(async () => {
        const tick = this.#spec.kind === 'child' ? null : this.#spec.tick;
        return tick === null ? 'yielded' : await tick(abort.signal, trigger);
      });
    } catch {
      outcome = 'failed'; // a tick that throws is a failed tick, counted toward the stand-down
    }
    if (this.#tick?.abort === abort) {
      this.#tick = null;
    }
    if (!abort.signal.aborted) {
      this.settle(outcome, { trigger: 'schedule', stoppedBy: null });
    }
    return outcome;
  }

  private startChild(child: ChildPart, trigger: Trigger): ChildRunFlow {
    const flow: ChildRunFlow = ChildRunFlow.start(child, {
      trigger,
      presence: () => this.presence(),
      stopping: () => this.#stop !== null,
      idle: () => {
        if (this.#run === flow) {
          this.#run = null;
        }
      },
      settle: (outcome, o) => {
        this.settle(outcome, o);
      },
    });
    this.#run = flow;
    return flow;
  }
  private settle(
    outcome: TickOutcome,
    o: { readonly trigger: Trigger; readonly stoppedBy: StoppedBy | null },
  ): void {
    const now = this.#deps.clock.now();
    this.#lastOutcome = outcome;
    this.#lastTickAt = now;
    if (outcome === 'changed') {
      this.#changedAt = now;
    }
    this.#baseMs = nextBaseMs({
      currentMs: this.#baseMs,
      outcome,
      intervalMs: this.#spec.intervalMs,
      ceilingMs: this.#spec.ceilingMs,
    });
    this.#failures = failuresAfter(this.#failures, outcome);
    // Only a failed tick completing the run starts a stand-down: a yield (a forced runNow included) keeps its end.
    if (outcome === 'failed' && this.#failures >= STAND_DOWN_AFTER_FAILURES) {
      this.#standDownUntil = now + this.#spec.standDownMs;
      const untilWallMs = Math.round(this.#deps.wallMs() - now + this.#standDownUntil);
      const value = formatStandDown({ untilWallMs, failures: this.#failures });
      this.#deps.state?.put(this.#spec.name, STAND_DOWN_KEY, value);
    } else if (outcome !== 'yielded' && this.#standDownUntil !== null) {
      this.endStandDown();
    }
    if (!this.#started) {
      return;
    }
    if (this.#standDownUntil !== null) {
      this.arm(Math.max(0, this.#standDownUntil - now), 'schedule');
    } else if (o.stoppedBy === 'game') {
      this.armGated(o.trigger); // R13: a game kill keeps the slot owed
    } else {
      this.arm(this.nextWaitMs(), 'schedule');
    }
  }
}

const coreOf = (engine: JobEngine): JobCore => ({
  kind: engine.kind,
  start: () => {
    engine.start();
  },
  runNow: async (o) => await engine.runNow(o),
  request: (o) => engine.request(o),
  cancel: () => engine.cancel(),
  progress: () => engine.progress(),
  status: () => engine.status(),
});

/** M1's job (S8 R27) over the engine: `stop` drops the tick at once and answers nothing (ninja until step 19c). */
export const createJob = (spec: M1JobSpec, deps: JobDeps): Job => {
  const engine = new JobEngine({ ...spec, kind: 'in-process' }, deps, null);
  return {
    ...coreOf(engine),
    stop: () => {
      // An in-process stop settles at once: nothing to wait for.
      engine.stop().catch(() => undefined);
    },
  };
};

/** A child job (S10 R6-R19): one spawned child per run, its row before its outcome, a stop that waits for the row. */
export const createChildJob = (spec: ChildSpec, deps: ChildJobDeps): M2Job => {
  const engine = new JobEngine(spec, deps, { spec, deps });
  return {
    ...coreOf(engine),
    stop: async () => {
      await engine.stop();
    },
  };
};
