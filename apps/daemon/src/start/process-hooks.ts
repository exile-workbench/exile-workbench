// The daemon's process hooks (S7 R8, R9): SIGINT and SIGTERM take the stop path, an uncaught exception or unhandled rejection the fatal path; all four leave when the daemon has exited.
import type { StopReason } from '../define-module.ts';

type HookEvent = 'SIGINT' | 'SIGTERM' | 'uncaughtException' | 'unhandledRejection';
type Listener = (value: unknown) => void;

/** The slice of `process` the hooks use: the seam a test passes a fake emitter through. */
export type ProcessEvents = {
  readonly once: (event: HookEvent, listener: Listener) => unknown;
  readonly on: (event: HookEvent, listener: Listener) => unknown;
  readonly off: (event: HookEvent, listener: Listener) => unknown;
};

/** The daemon life the hooks drive: its stop and fatal paths and the exit code it settles. */
export type HookedLife = {
  readonly stop: (reason: StopReason) => void;
  readonly fatal: (error: Error) => void;
  readonly exited: Promise<number>;
};

/** A thrown or rejected value as an `Error`: an `Error` stays itself, anything else becomes its string. */
export const toError = (value: unknown): Error =>
  value instanceof Error ? value : new Error(String(value));

/**
 * Attaches the four hooks and removes them exactly when `exited` settles: a stop or a fatal
 * in progress keeps its fatal path, and a finished daemon in a test process never acts on a later run's events.
 */
export const installProcessHooks = (events: ProcessEvents, life: HookedLife): void => {
  const onSignal: Listener = () => {
    life.stop('signal');
  };
  const onFatal: Listener = (value) => {
    life.fatal(toError(value));
  };
  // A signal hook fires once: a second signal finds Node's default again and ends a stop that hangs.
  const hooks = [
    { event: 'SIGINT', attach: 'once', listener: onSignal },
    { event: 'SIGTERM', attach: 'once', listener: onSignal },
    { event: 'uncaughtException', attach: 'on', listener: onFatal },
    { event: 'unhandledRejection', attach: 'on', listener: onFatal },
  ] as const;
  for (const { event, attach, listener } of hooks) {
    events[attach](event, listener);
  }
  const remove = (): void => {
    for (const { event, listener } of hooks) {
      events.off(event, listener);
    }
  };
  life.exited.then(remove, remove);
};
