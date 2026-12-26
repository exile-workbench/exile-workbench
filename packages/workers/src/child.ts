// The child runner (S10 R6, R8, R11, R14, R19, R25): one spawned child, one ending, every wait on the injected monotonic clock.
import type { ProgressLine } from '@exile-workbench/contracts';
import type { LineReader, LineReaderDeps } from './child-lines.ts';
import type { Cancel, MonotonicClock } from './clock.ts';
import type { Ending, StoppedBy } from './run-record.ts';
import type { PresencePolicy, PresenceState } from './schedule.ts';

export type ChildCommand = {
  /** A file name in binDir ('ew-backup.exe') or an absolute path (tests: process.execPath). */
  readonly exe: string;
  /** Read per run. */
  readonly args: () => readonly string[];
  readonly timeoutMs: number;
};

type SpawnOptions = {
  readonly windowsHide: true;
  readonly detached: false;
  readonly stdio: readonly ['ignore' | 'pipe', 'pipe', 'pipe'];
  readonly shell: false;
};

type SpawnRequest = {
  readonly exe: string;
  readonly args: readonly string[];
  readonly options: SpawnOptions;
};

/** One spawned child as the runner sees it. `pid` undefined = the spawn failed. */
export type ChildHandle = {
  readonly pid: number | undefined;
  readonly onStdout: (fn: (chunk: string) => void) => void;
  readonly onStderr: (fn: (chunk: string) => void) => void;
  readonly onError: (fn: (error: Error) => void) => void;
  readonly onClose: (fn: (code: number | null) => void) => void;
  readonly kill: () => void;
  /** Writes `text` as the last of the child's stdin, when the request asked for a pipe. */
  readonly say?: (text: string) => void;
};

/** The spawn port (R26): the node adapter in production, a fake in unit tests. */
export type Spawn = (req: SpawnRequest) => ChildHandle;

type ChildResult = {
  readonly ending: Ending;
  readonly pid: number | null;
  readonly startedAtMono: number;
  readonly progress: ProgressLine | null;
  readonly tail: string;
};

export type ChildRun = {
  /** S39 R24: the one answer a running child waits for on a piped stdin; nothing once it ended or is being ended. */
  readonly say: (text: string) => void;
  readonly cancel: (by: 'owner' | 'shutdown') => void;
  readonly done: Promise<ChildResult>;
  /** True from `job.slow-to-end` until the child's close: no second child may start beside it. */
  readonly lingering: () => boolean;
  readonly closed: Promise<void>;
};

type ChildRunDeps = {
  readonly spawn: Spawn;
  readonly command: ChildCommand;
  /** The resolved exe (R5). */
  readonly exe: string;
  readonly job: string;
  readonly clock: MonotonicClock;
  readonly presence: () => PresenceState;
  readonly policy: PresencePolicy;
  readonly lines: LineReader;
  readonly log: LineReaderDeps['log'];
  /** Absent = the child has no stdin. */
  readonly stdin?: 'pipe';
};

const SPAWN_OPTIONS: SpawnOptions = {
  windowsHide: true,
  detached: false,
  stdio: ['ignore', 'pipe', 'pipe'],
  shell: false,
} as const;

const GAME_POLL_MS = 5000; // R11
const KILL_GRACE_MS = 10_000; // R8, a kill while the daemon runs
const STOP_BOUND_MS = 3000; // R14, a kill at the daemon's stop

// A close without an exit code that the runner did not ask for (a kill from outside): failed, never a pass (R9).
const NO_CODE = -1;

type Phase = 'running' | 'killing' | 'ended';

const messageOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** One run's state: the phase, its armed timers and the two promises the engine awaits. */
class ChildRunner {
  readonly #deps: ChildRunDeps;
  readonly #done = Promise.withResolvers<ChildResult>();
  readonly #closed = Promise.withResolvers<undefined>();
  readonly #startedAtMono: number;
  #phase: Phase = 'running';
  #handle: ChildHandle | null = null;
  #pid: number | null = null;
  #killedBy: StoppedBy | null = null;
  #timeout: Cancel | null = null;
  #poll: Cancel | null = null;
  #wait: { readonly cancel: Cancel; readonly at: number } | null = null;
  #linger: Cancel | null = null;
  #lingering = false;
  #shutdownAsked = false;
  #closedSettled = false;

  constructor(deps: ChildRunDeps) {
    this.#deps = deps;
    this.#startedAtMono = deps.clock.now();
  }

  get done(): Promise<ChildResult> {
    return this.#done.promise;
  }

  get closed(): Promise<void> {
    return this.#closed.promise;
  }

  get lingering(): boolean {
    return this.#lingering;
  }

  start(): void {
    const deps = this.#deps;
    let handle: ChildHandle;
    try {
      handle = deps.spawn({
        exe: deps.exe,
        args: deps.command.args(),
        options: { ...SPAWN_OPTIONS, stdio: [deps.stdin ?? 'ignore', 'pipe', 'pipe'] },
      });
    } catch (e) {
      this.spawnFailed(messageOf(e));
      return;
    }
    this.#handle = handle;
    this.#pid = handle.pid ?? null;
    handle.onStdout((chunk) => {
      if (this.#phase !== 'ended') {
        deps.lines.stdout(chunk);
      }
    });
    handle.onStderr((chunk) => {
      if (this.#phase !== 'ended') {
        deps.lines.stderr(chunk);
      }
    });
    handle.onError((error) => {
      this.onError(error);
    });
    handle.onClose((code) => {
      this.onClose(code);
    });
    this.#timeout = deps.clock.setTimer(deps.command.timeoutMs, () => {
      this.#timeout = null;
      this.kill('timeout');
    });
    if (deps.policy === 'only-while-closed') {
      this.armPoll();
    }
  }

  say(text: string): void {
    if (this.#phase === 'running') {
      this.#handle?.say?.(text);
    }
  }

  cancel(by: 'owner' | 'shutdown'): void {
    if (by === 'shutdown') {
      this.#shutdownAsked = true;
    }
    if (this.#phase === 'running') {
      this.kill(by);
    } else if (by === 'shutdown') {
      this.boundForShutdown();
    }
  }

  private armPoll(): void {
    this.#poll = this.#deps.clock.setTimer(GAME_POLL_MS, () => {
      this.#poll = null;
      if (this.#phase !== 'running') {
        return;
      }
      // R11: only `running` kills, `unknown` mid-run keeps the child running.
      if (this.#deps.presence() === 'running') {
        this.kill('game');
      } else {
        this.armPoll();
      }
    });
  }

  private kill(by: StoppedBy): void {
    if (this.#phase !== 'running') {
      return;
    }
    this.#phase = 'killing';
    this.#killedBy = by;
    this.cancelRunTimers();
    try {
      this.#handle?.kill();
    } catch (e) {
      this.#deps.log.warn({
        job: this.#deps.job,
        code: 'job.kill-failed',
        by,
        error: messageOf(e),
      });
    }
    // A close inside kill() already ended the run: no wait to arm.
    if (this.phase() !== 'killing') {
      return;
    }
    this.armWait(by === 'shutdown' ? STOP_BOUND_MS : KILL_GRACE_MS);
  }

  private armWait(ms: number): void {
    this.#wait?.cancel();
    this.#wait = {
      at: this.#deps.clock.now() + ms,
      cancel: this.#deps.clock.setTimer(ms, () => {
        this.#wait = null;
        this.onWaitExpired();
      }),
    };
  }

  // R14: the daemon's stop waits at most 3,000 ms for a close, whatever wait or linger was running.
  private boundForShutdown(): void {
    const now = this.#deps.clock.now();
    if (this.#phase === 'killing' && this.#wait !== null && this.#wait.at - now > STOP_BOUND_MS) {
      this.armWait(STOP_BOUND_MS);
    } else if (this.#phase === 'ended' && !this.#closedSettled && this.#linger === null) {
      this.#linger = this.#deps.clock.setTimer(STOP_BOUND_MS, () => {
        this.#linger = null;
        this.settleClosed();
      });
    }
  }

  private onWaitExpired(): void {
    const by = this.#killedBy ?? 'owner';
    this.#deps.log.warn({ job: this.#deps.job, code: 'job.slow-to-end', by });
    this.#lingering = true;
    this.end({ kind: 'killed', by });
    // R14: after a shutdown the engine waits no longer for the close, the wait already ran inside its 3,000 ms.
    if (this.#shutdownAsked) {
      this.settleClosed();
    }
  }

  private onError(error: Error): void {
    // A spawn that never started a process ends the run, any later error (a failed kill) is only logged.
    if (this.#phase === 'running' && this.#handle?.pid === undefined) {
      this.spawnFailed(error.message);
      return;
    }
    this.#deps.log.warn({ job: this.#deps.job, code: 'job.child-error', error: error.message });
  }

  private onClose(code: number | null): void {
    if (this.#phase === 'running') {
      // The row then stores -1, a code no process returned: it marks a close without one.
      this.end({ kind: 'exited', code: code ?? NO_CODE });
    } else if (this.#phase === 'killing') {
      // R8: stopped_by is the runner's reason, the killed child's exit code is never read.
      this.end({ kind: 'killed', by: this.#killedBy ?? 'owner' });
    }
    this.markClosed();
  }

  private spawnFailed(error: string): void {
    this.#pid = null;
    this.end({ kind: 'spawn-failed', error });
    this.markClosed();
  }

  private markClosed(): void {
    this.#lingering = false;
    this.#linger?.();
    this.#linger = null;
    this.settleClosed();
  }

  private settleClosed(): void {
    this.#closedSettled = true;
    this.#closed.resolve(undefined);
  }

  private phase(): Phase {
    return this.#phase;
  }

  private cancelRunTimers(): void {
    this.#timeout?.();
    this.#timeout = null;
    this.#poll?.();
    this.#poll = null;
  }

  // R8: the first ending wins, a later close, error, timer or cancel never changes `done`.
  private end(ending: Ending): void {
    if (this.#phase === 'ended') {
      return;
    }
    this.#phase = 'ended';
    this.cancelRunTimers();
    this.#wait?.cancel();
    this.#wait = null;
    this.#deps.lines.end();
    this.#done.resolve({
      ending,
      pid: this.#pid,
      startedAtMono: this.#startedAtMono,
      progress: this.#deps.lines.progress(),
      tail: this.#deps.lines.tail(),
    });
  }
}

/** Spawns the child and answers its run (R6): no priority call, no preload, the child owns both (E-S10-10, E-S10-11). */
export const runChild = (deps: ChildRunDeps): ChildRun => {
  const runner = new ChildRunner(deps);
  runner.start();
  return {
    say: (text) => {
      runner.say(text);
    },
    cancel: (by) => {
      runner.cancel(by);
    },
    done: runner.done,
    lingering: () => runner.lingering,
    closed: runner.closed,
  };
};
