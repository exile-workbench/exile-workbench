// The supervisor's state (S16 R26-R31): the view the overlay shows, the tracked child, the counters, behind small cells so each step of supervisor.ts reads and writes it without owning it. Exports the view types, viewText, trackChild, createCore.
import type { DaemonClient } from '../daemon-client/client.ts';
import { messageOf } from '../error-text.ts';
import { NO_LOG, type DaemonLogRead } from './daemon-log.ts';
import type { LaunchOptions, LaunchPorts, StatusRead } from './launcher.ts';
import type { DaemonExit } from './spawn.ts';

type Restarting = { readonly attempt: number; readonly of: number; readonly cause: string };

/** What the overlay sees of its daemon now. */
export type DaemonView =
  | {
      readonly kind: 'starting';
      readonly sinceMs: number;
      /** Null for a first start, a retry or a deliberate restart; set while healing a crash. */
      readonly restarting: Restarting | null;
    }
  | {
      readonly kind: 'running';
      readonly origin: 'started' | 'reused';
      readonly client: DaemonClient;
    }
  /** `reason`: what happened, in the user's words; `detail`: the cause for a copyable second line (W5). */
  | { readonly kind: 'failed'; readonly reason: string; readonly detail?: string }
  | { readonly kind: 'stopped' };

/** Whole seconds, as the state's words show them. */
export const seconds = (ms: number): string => String(Math.max(0, Math.floor(ms / 1000)));

/** The state in the words the panel and the tray show (R26-R28). */
export const viewText = (view: DaemonView, nowMs: number): string => {
  switch (view.kind) {
    case 'starting': {
      const elapsed = `${seconds(nowMs - view.sinceMs)} s so far`;
      const r = view.restarting;
      return r === null
        ? `the daemon is starting (${elapsed})`
        : `the daemon stopped (${r.cause}) and is restarting, attempt ${String(r.attempt)} of ${String(r.of)} (${elapsed})`;
    }
    case 'running':
      return 'the daemon is running';
    case 'failed':
      return view.reason;
    case 'stopped':
      return 'the overlay is quitting';
  }
};

/** One mutable value behind a getter and a setter. */
type Cell<T> = { readonly get: () => T; readonly put: (value: T) => void };

const cell = <T>(initial: T): Cell<T> => {
  let value = initial;
  return {
    get: () => value,
    put: (next) => {
      value = next;
    },
  };
};

/** A spawned daemon as the supervisor tracks it. */
export type Child = {
  readonly spawned: ReturnType<LaunchPorts['spawn']>;
  readonly sinceWall: number;
  /** A restart child's early exit is one more crash; a launch child's is the launch's failure. */
  readonly mode: 'launch' | 'restart';
  /** The launch probe's own read, still open when its cut passed: a late answer is another daemon's on the port (R26). Null: none was asked. */
  readonly asked: Promise<StatusRead> | null;
  readonly exit: Cell<DaemonExit | null>;
  readonly deliberate: Cell<boolean>;
  readonly ready: Cell<boolean>;
  /** Settles `exited` when the process ends, after the exit handler ran. */
  readonly exited: Promise<'exited'>;
};

export const trackChild = (
  spawned: Child['spawned'],
  at: Pick<Child, 'sinceWall' | 'mode' | 'asked'>,
): Child => ({
  spawned,
  ...at,
  exit: cell<DaemonExit | null>(null),
  deliberate: cell(false),
  ready: cell(false),
  exited: spawned.exited.then(() => 'exited' as const),
});

export type SupervisorDeps = {
  readonly options: LaunchOptions;
  readonly ports: LaunchPorts;
  /** The daemon's own log since a wall time (daemon-log.ts); absent = no log read. */
  readonly daemonLog?: (sinceWallMs: number) => DaemonLogRead;
  /** Wall ms for the log's `time`; absent = 0, every line counts. */
  readonly nowWall?: () => number;
  /** R28, A5: the give-up notification, never a window. */
  readonly alert?: (text: string) => void;
};

/** The state and the few operations every step shares. */
export type Core = {
  readonly options: LaunchOptions;
  readonly ports: LaunchPorts;
  readonly daemonLog: (sinceWallMs: number) => DaemonLogRead;
  readonly nowWall: () => number;
  readonly alert: (text: string) => void;
  readonly view: () => DaemonView;
  readonly set: (view: DaemonView) => void;
  readonly onChange: (listener: (view: DaemonView) => void) => void;
  /** Resolves once the view is no longer `starting`. */
  readonly settled: () => Promise<void>;
  /** Whether a step started under `gen` still owns the state (no later step, no quit). */
  readonly current: (gen: number) => boolean;
  readonly next: () => number;
  readonly fail: (gen: number, reason: string, detail?: string) => void;
  readonly background: (work: Promise<void>) => void;
  readonly gen: Cell<number>;
  readonly child: Cell<Child | null>;
  readonly crashes: Cell<number>;
  /** S16 R29a: asked-for restarts in a row (POST /restart), bounded like the crashes. */
  readonly restarts: Cell<number>;
  /** R30: the next exit 75 answers the overlay's own POST /restart, never counted. */
  readonly ownRestart: Cell<boolean>;
  readonly readyAt: Cell<number | null>;
  readonly quitting: Cell<boolean>;
  readonly connection: Cell<{ readonly client: DaemonClient; readonly port: number } | null>;
};

export const createCore = (deps: SupervisorDeps): Core => {
  const listeners: ((view: DaemonView) => void)[] = [];
  const waiters: (() => void)[] = [];
  const view = cell<DaemonView>({ kind: 'starting', sinceMs: deps.ports.now(), restarting: null });
  const gen = cell(0);
  const quitting = cell(false);
  const set = (next: DaemonView): void => {
    view.put(next);
    if (next.kind !== 'starting') {
      for (const done of waiters.splice(0)) {
        done();
      }
    }
    for (const listener of listeners) {
      listener(next);
    }
  };
  const current = (g: number): boolean => g === gen.get() && !quitting.get();
  return {
    options: deps.options,
    ports: deps.ports,
    daemonLog: deps.daemonLog ?? ((): DaemonLogRead => NO_LOG),
    nowWall: deps.nowWall ?? ((): number => 0),
    alert: deps.alert ?? ((): void => undefined),
    view: view.get,
    set,
    onChange: (listener) => listeners.push(listener),
    settled: async () =>
      new Promise<void>((resolve) => {
        waiters.push(resolve);
      }),
    current,
    next: () => {
      gen.put(gen.get() + 1);
      return gen.get();
    },
    fail: (g, reason, detail) => {
      if (current(g)) {
        const why = detail === undefined ? '' : ` (${detail})`;
        deps.options.log(`launcher: ${reason}${why}`);
        set(detail === undefined ? { kind: 'failed', reason } : { kind: 'failed', reason, detail });
      }
    },
    background: (work) => {
      work.catch((error: unknown) => {
        deps.options.log(`launcher: supervisor failed: ${messageOf(error)}`);
      });
    },
    gen,
    child: cell<Child | null>(null),
    crashes: cell(0),
    restarts: cell(0),
    ownRestart: cell(false),
    readyAt: cell<number | null>(null),
    quitting,
    connection: cell<{ readonly client: DaemonClient; readonly port: number } | null>(null),
  };
};
