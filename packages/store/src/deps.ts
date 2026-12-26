// Injected dependencies of the store (S5 R24): the store reads no clock and starts no timer of its own.

/** Wall time for row times, monotonic time and timers for every wait, retry and timeout. */
export type StoreClocks = {
  readonly nowMs: () => number;
  readonly monoMs: () => number;
  /** Runs `fn` once `ms` of monotonic time have passed. Returns a cancel function. */
  readonly setTimeout: (fn: () => void, ms: number) => () => void;
  /** One macrotask hop, not a wait (S5 AC54, S9 R29, S13 R16): the daemon passes the real setImmediate, unit tests a fake. */
  readonly yieldMacrotask: () => Promise<void>;
};

/** The subset of pino the daemon's logger satisfies structurally. */
export type StoreLogger = {
  readonly info: (obj: object, msg: string) => void;
  readonly warn: (obj: object, msg: string) => void;
  readonly error: (obj: object, msg: string) => void;
};
