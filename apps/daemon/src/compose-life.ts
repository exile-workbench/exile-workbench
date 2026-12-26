// The daemon's life (ADR-0003, S7 R8, R9): the close stack, the stop path bounded by its drain and every closer's bound, and the fatal path.
import { DAEMON_RESTART_EXIT_CODE } from '@exile-workbench/contracts/daemon-place';
import type { Clock } from './adapters/clock.ts';
import type { StopReason } from './define-module.ts';
import type { DaemonLog } from './log/logger.ts';
import { createCloseStack } from './start/close-stack.ts';
import { toError } from './start/process-hooks.ts';
import type { Traffic } from './start/traffic.ts';

export type Io = {
  readonly stdout: (text: string) => void;
  readonly stderr: (text: string) => void;
};
// What the start steps attach as they open: the logger exists only after the token step.
// S48 R17: the crash note's writer, attached once the plugins loaded.
type Attached = {
  log: DaemonLog | null;
  traffic: Traffic | null;
  crashNote?: (error: Error) => Promise<void>;
};

const DRAIN_MS = 5000;
const FATAL_BOUND_MS = 3000;

export const messageOf = (value: unknown): string => toError(value).message;

/**
 * The stop's exit code (S7 R8, R8a): 1 after a fatal; an asked-for restart 75 even when a closer failed (it is named
 * already), so the overlay's supervisor starts the daemon again; any other stop 0 when clean, else 1.
 */
const exitCodeOf = (stop: {
  readonly reason: StopReason;
  readonly clean: boolean;
  readonly fatal: boolean;
}): number => {
  if (stop.fatal) {
    return 1;
  }
  if (stop.reason === 'restart') {
    return DAEMON_RESTART_EXIT_CODE;
  }
  return stop.clean ? 0 : 1;
};

type FatalDeps = {
  readonly io: Io;
  readonly attached: Attached;
  readonly markStopping: () => void;
  readonly closeNow: () => Promise<boolean>;
  readonly finish: (code: number) => void;
  readonly sleep: Clock['sleep'];
};

// R9: one fatal line with the stack, the close path bounded by 3000 ms, exit 1 either way.
const fatalPath =
  (deps: FatalDeps) =>
  (error: Error): void => {
    if (deps.attached.log === null) {
      deps.io.stderr(`daemon.fatal: ${error.stack ?? error.message}\n`);
    } else {
      deps.attached.log.logger.fatal({ err: error }, 'fatal');
    }
    deps.markStopping();
    const end = (): void => {
      deps.finish(1);
    };
    // R17: the note is written first, inside the same bound as the close.
    const noted = deps.attached.crashNote?.(error) ?? Promise.resolve();
    const closed = noted.then(deps.closeNow, deps.closeNow);
    Promise.race([closed, deps.sleep(FATAL_BOUND_MS)]).then(end, end);
  };
// R8: one line names every closer that passed its bound and has still not settled when the process ends.
const openReporter = (io: Io, attached: Attached, open: () => readonly string[]) => (): void => {
  const names = open();
  if (names.length === 0) {
    return;
  }
  if (attached.log === null) {
    io.stderr(`daemon.stop: still open at exit: ${names.join(', ')}\n`);
  } else {
    attached.log.logger.error({ open: names }, 'closers still open at exit');
  }
};

/** The stop and fatal paths over an injected sleep: the seam the DRAIN_MS bound and every closer's bound are tested through (S7 R8, AC7, AC27-AC29). */
export const createLife = (io: Io, sleep: Clock['sleep']) => {
  const attached: Attached = { log: null, traffic: null };
  const state = { stopping: false, fatal: false, finished: false };
  const exit = Promise.withResolvers<number>();
  const report = (what: string, error: unknown): void => {
    if (attached.log === null) {
      io.stderr(`daemon.close: ${what}: ${messageOf(error)}\n`);
    } else {
      attached.log.logger.error({ err: toError(error) }, `${what} did not close`);
    }
  };
  const stack = createCloseStack(report, sleep);
  const reportOpen = openReporter(io, attached, stack.open);
  const finish = (code: number): void => {
    if (!state.finished) {
      state.finished = true;
      reportOpen();
      attached.log?.logger.info({ code }, 'stopped');
      attached.log?.close();
      exit.resolve(code);
    }
  };
  const closeNow = async (): Promise<boolean> => {
    attached.traffic?.closeListener();
    return stack.closeAll();
  };
  const stop = (reason: StopReason): void => {
    if (state.stopping) {
      return;
    }
    state.stopping = true;
    attached.log?.logger.info({ reason, boundMs: DRAIN_MS + stack.boundMs() }, 'stopping');
    const drained = async (): Promise<boolean> => {
      await attached.traffic?.drain(DRAIN_MS);
      return closeNow();
    };
    drained().then(
      (clean) => {
        // R9: a fatal during the stop ends it with 1 whatever the close's outcome.
        finish(exitCodeOf({ reason, clean, fatal: state.fatal }));
      },
      (error: unknown) => {
        report('stop', error);
        finish(exitCodeOf({ reason, clean: false, fatal: state.fatal }));
      },
    );
  };
  const markStopping = (): void => {
    state.stopping = true;
    state.fatal = true;
  };
  const fatal = fatalPath({ io, attached, markStopping, closeNow, finish, sleep });
  const isStopping = (): boolean => state.stopping;
  const attach = (part: Partial<Attached>): void => {
    Object.assign(attached, part);
  };
  return { attach, ...stack, finish, stop, fatal, isStopping, exited: exit.promise };
};

export type Life = ReturnType<typeof createLife>;
