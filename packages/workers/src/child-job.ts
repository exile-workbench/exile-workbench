// The job engine's start reads and child run (S10 R10, R12, R14, R15, R18): the stand-down and history reads at define, one run from its spawn to its row, the row before the outcome settles.
import type { Game, ProgressLine, Result } from '@exile-workbench/contracts';
import { createLineReader, type LineReader, type LineReaderDeps } from './child-lines.ts';
import { runChild, type ChildCommand, type ChildRun, type Spawn } from './child.ts';
import type { Cancel, MonotonicClock } from './clock.ts';
import { coveredUntil, firstWake, seedAgeMs } from './due.ts';
import { restoreStandDown, STAND_DOWN_KEY } from './durable.ts';
import { buildRunDraft, type JobRunDraft, type StoppedBy, type Trigger } from './run-record.ts';
import type { PresencePolicy, PresenceState, TickOutcome } from './schedule.ts';

/** R10, R12, R18: a job's `job_runs` rows keyed by job, newest first. */
export type JobHistoryPort = {
  readonly newest: (job: string, n: number) => Result<readonly JobRunDraft[], unknown>;
  readonly newestChanged: (job: string) => Result<JobRunDraft | null, unknown>;
  readonly append: (row: JobRunDraft) => Promise<Result<unknown, unknown>>;
};

/** R15, R16: durable job state keyed by job, the registry's `JobStateApi` (a read error is any value). */
export type JobStatePort = {
  readonly get: (job: string, key: string) => Result<string | null, unknown>;
  readonly put: (job: string, key: string, value: string) => void;
};

type JobLog = LineReaderDeps['log'];

/** R15: a stored stand-down still ahead of the wall clock, clamped to standDownMs; a failed or unreadable read warns `job.state-unreadable`. */
const readStandDown = (o: {
  readonly name: string;
  readonly state: JobStatePort;
  readonly nowWallMs: number;
  readonly standDownMs: number;
  readonly log: JobLog | undefined;
}): { readonly remainingMs: number; readonly failures: number } | null => {
  const got = o.state.get(o.name, STAND_DOWN_KEY);
  if (!got.ok) {
    o.log?.warn({ job: o.name, code: 'job.state-unreadable' });
    return null;
  }
  return restoreStandDown({
    raw: got.value,
    nowWallMs: o.nowWallMs,
    standDownMs: o.standDownMs,
    warn: (fields) => {
      o.log?.warn({ job: o.name, code: 'job.state-unreadable', ...fields });
    },
  });
};

/** The define reads (R3, R12, R15, R18): a failed read reads as none, a failed history read with one `job.history-unread` warn. */
export const readJobStart = (o: {
  readonly name: string;
  readonly nowWallMs: number;
  readonly spec: {
    readonly standDownMs: number;
    readonly intervalMs: number;
    readonly degradedAfterMs: number;
  };
  readonly state: JobStatePort | undefined;
  readonly child: { readonly history: JobHistoryPort; readonly warmUpMs: number } | null;
  readonly log: JobLog | undefined;
}): {
  readonly standDown: { readonly remainingMs: number; readonly failures: number } | null;
  readonly child: ChildStart | null;
} => {
  const { name, nowWallMs, spec } = o;
  const standDown =
    o.state === undefined
      ? null
      : readStandDown({
          name,
          state: o.state,
          nowWallMs,
          standDownMs: spec.standDownMs,
          log: o.log,
        });
  const child =
    o.child === null
      ? null
      : readChildStart({
          name,
          history: o.child.history,
          nowWallMs,
          spec: { ...spec, warmUpMs: o.child.warmUpMs },
          unread: () => {
            o.log?.warn({ job: name, code: 'job.history-unread' });
          },
        });
  return { standDown, child };
};

/** E-S10-1, E-S10-6: a closed-only job never starts while the game runs or presence is unknown, whatever `force`. */
export const closedOnlyRefusal = (
  policy: PresencePolicy,
  read: () => PresenceState,
): 'game-running' | 'gated' | null => {
  if (policy !== 'only-while-closed') {
    return null;
  }
  const state = read();
  if (state === 'running') {
    return 'game-running';
  }
  return state === 'unknown' ? 'gated' : null;
};

const ROW_BOUND_MS = 2000; // R14, the row write after the close
const NEWEST_ROWS = 2; // R12

type ChildStart = {
  readonly firstWake: { readonly ms: number; readonly trigger: Trigger };
  /** The age of the newest `changed` run, null without one (R18). */
  readonly ageMs: number | null;
};

/** R12 the first wake, R18 the degraded seed: a failed read reads as no rows (R3) and calls `unread`. */
const readChildStart = (o: {
  readonly name: string;
  readonly history: JobHistoryPort;
  readonly nowWallMs: number;
  readonly spec: {
    readonly intervalMs: number;
    readonly warmUpMs: number;
    readonly degradedAfterMs: number;
  };
  readonly unread: () => void;
}): ChildStart => {
  const newest = o.history.newest(o.name, NEWEST_ROWS);
  const changed = o.history.newestChanged(o.name);
  if (!newest.ok || !changed.ok) {
    o.unread();
  }
  return {
    firstWake: firstWake({
      coveredUntil: coveredUntil(newest.ok ? newest.value : []),
      nowWallMs: o.nowWallMs,
      intervalMs: o.spec.intervalMs,
      warmUpMs: o.spec.warmUpMs,
    }),
    ageMs: seedAgeMs({
      changedEndedAt: changed.ok ? (changed.value?.endedAt ?? null) : null,
      nowWallMs: o.nowWallMs,
      degradedAfterMs: o.spec.degradedAfterMs,
    }),
  };
};

/** What one run reads from its job's spec and deps. */
type ChildRunPart = {
  readonly spec: {
    readonly name: string;
    readonly game: Game | null;
    readonly command: ChildCommand;
    readonly presence: { readonly policy: PresencePolicy };
  };
  readonly deps: {
    readonly exe: string;
    readonly spawn: Spawn;
    readonly clock: MonotonicClock;
    readonly wallMs: () => number;
    readonly history: JobHistoryPort;
    readonly log: JobLog;
  };
};

type ChildRunHooks = {
  readonly trigger: Trigger;
  readonly presence: () => PresenceState;
  readonly stopping: () => boolean;
  /** Once the run neither runs nor lingers: before `settle`, or at a lingering child's close. */
  readonly idle: () => void;
  readonly settle: (
    outcome: TickOutcome,
    o: { readonly trigger: Trigger; readonly stoppedBy: StoppedBy | null },
  ) => void;
};

/** One child run, kept by the engine from its spawn until it settled and its process closed (a linger included). */
export class ChildRunFlow {
  readonly #part: ChildRunPart;
  readonly #hooks: ChildRunHooks;
  readonly #lines: LineReader;
  readonly #run: ChildRun;
  readonly #startedAt: number;
  readonly #outcome = Promise.withResolvers<TickOutcome>();
  #ended = false;
  #endedAt = 0;
  /** Set while the row write is pending: answers the write as not recorded (R14's 2,000 ms). */
  #giveUp: (() => void) | null = null;
  #bound: Cancel | null = null;

  private constructor(part: ChildRunPart, hooks: ChildRunHooks) {
    const { spec, deps } = part;
    this.#part = part;
    this.#hooks = hooks;
    this.#lines = createLineReader({ job: spec.name, log: deps.log });
    this.#startedAt = deps.wallMs();
    this.#run = runChild({
      spawn: deps.spawn,
      command: spec.command,
      exe: deps.exe,
      job: spec.name,
      clock: deps.clock,
      presence: hooks.presence,
      policy: spec.presence.policy,
      lines: this.#lines,
      log: deps.log,
    });
  }

  /** Spawns the child; the flow follows it to its row and its settle. */
  static start(part: ChildRunPart, hooks: ChildRunHooks): ChildRunFlow {
    const flow = new ChildRunFlow(part, hooks);
    flow.finish().then(flow.#outcome.resolve, flow.#outcome.reject);
    return flow;
  }

  /** Settles once the row is written (or given up) and the outcome settled. */
  get flow(): Promise<TickOutcome> {
    return this.#outcome.promise;
  }

  progress(): ProgressLine | null {
    return this.#ended ? null : this.#lines.progress();
  }

  // R19: only a child still in its run can be killed by the user.
  cancel(): boolean {
    if (this.#ended) {
      return false;
    }
    this.#run.cancel('owner');
    return true;
  }

  // R14: the kill takes at most 3,000 ms to a close (Task 12), the row 2,000 ms more.
  async shutdown(): Promise<void> {
    this.#run.cancel('shutdown');
    if (this.#giveUp !== null) {
      this.armRowBound();
    }
    await Promise.all([this.#outcome.promise, this.#run.closed]);
  }

  // R10 (CR6): the row is appended before the outcome settles in memory; a refused append still settles.
  private async finish(): Promise<TickOutcome> {
    const { spec, deps } = this.#part;
    const result = await this.#run.done;
    this.#ended = true;
    this.#endedAt = deps.clock.now();
    const draft = buildRunDraft({
      job: spec.name,
      game: spec.game,
      trigger: this.#hooks.trigger,
      pid: result.pid,
      startedAt: this.#startedAt,
      endedAt: deps.wallMs(),
      ending: result.ending,
      progress: result.progress,
      logTail: result.tail,
    });
    if (!(await this.record(draft))) {
      deps.log.warn({ job: spec.name, code: 'job.run-not-recorded' });
    }
    if (this.#run.lingering()) {
      this.#run.closed.then(this.#hooks.idle, () => undefined);
    } else {
      this.#hooks.idle();
    }
    this.#hooks.settle(draft.outcome, { trigger: this.#hooks.trigger, stoppedBy: draft.stoppedBy });
    return draft.outcome;
  }

  private async record(draft: JobRunDraft): Promise<boolean> {
    const gaveUp = Promise.withResolvers<boolean>();
    this.#giveUp = () => {
      gaveUp.resolve(false);
    };
    if (this.#hooks.stopping()) {
      this.armRowBound();
    }
    const written = this.#part.deps.history.append(draft).then(
      (answer) => answer.ok,
      () => false,
    );
    const ok = await Promise.race([written, gaveUp.promise]);
    this.#giveUp = null;
    this.#bound?.();
    this.#bound = null;
    return ok;
  }

  // R14: once the daemon stops, the row write gets 2,000 ms from the close.
  private armRowBound(): void {
    if (this.#bound !== null) {
      return;
    }
    const { clock } = this.#part.deps;
    const left = Math.max(0, this.#endedAt + ROW_BOUND_MS - clock.now());
    this.#bound = clock.setTimer(left, () => {
      this.#bound = null;
      this.#giveUp?.();
    });
  }
}
