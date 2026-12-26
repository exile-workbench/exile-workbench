// The durable saver (R22, R24): one save at a time with the newest rows, each putDurable attempt raced against 250 ms, one retry.
import { PUT_DURABLE_ATTEMPT_TIMEOUT_MS } from './constants.ts';
import type { BankStorePort } from './store-port.ts';
import type { BankLog, MonotonicClock, RowKey } from './types.ts';

export type SaveRow = { readonly row: RowKey; readonly json: string };

/** `atMs` = the monotonic instant the save resolved or failed (R6 stamps releases at it). A skipped save is `ok`. */
type SaveOutcome = { readonly ok: boolean; readonly atMs: number };

/** R24, R30 `persisted`: `lastStoredMs` is the monotonic instant of the last good save, `null` before the first. */
export type SaveHealth = {
  readonly consecutiveFailures: number;
  readonly lastStoredMs: number | null;
};

/** The rows, or a function encoding them when the save starts. */
type SaveRows = readonly SaveRow[] | (() => readonly SaveRow[]);

export type Saver = {
  readonly save: (rows: SaveRows, opts: { readonly force: boolean }) => Promise<SaveOutcome>;
  readonly health: () => SaveHealth;
};

export type SaverDeps = {
  readonly store: Pick<BankStorePort, 'putDurable'>;
  readonly mono: MonotonicClock;
  readonly log: BankLog;
};

/** R24: a failed attempt is retried once at once, then the save counts as failed. */
const ATTEMPTS = 2;

type Waiter = (outcome: SaveOutcome) => void;

type Pending = {
  readonly parts: readonly SaveRows[];
  readonly force: boolean;
  readonly waiters: readonly Waiter[];
};

const keyOf = (row: RowKey): string => `${row.kind}:${row.id}`;

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

type AttemptDeps = SaverDeps & { readonly stored: Map<string, string> };

/**
 * Runs the attempts of one save. Callbacks, not awaits: the timeout's timer starts the retry inside
 * the same clock tick, so a hung store resolves the save at exactly 2 x 250 ms.
 */
const runAttempts = (
  deps: AttemptDeps,
  rows: readonly SaveRow[],
  onDone: (result: 'stored' | 'failed') => void,
): void => {
  const remaining = new Map(rows.map((r) => [keyOf(r.row), r]));
  const start = (attempt: number): void => {
    let settled = false;
    const end = (failure: string | null): void => {
      if (settled) {
        return;
      }
      settled = true;
      cancel();
      if (failure === null) {
        onDone('stored');
        return;
      }
      deps.log.warn({ event: 'bank.save.attempt-failed', attempt, error: failure });
      if (attempt < ATTEMPTS) {
        start(attempt + 1);
        return;
      }
      onDone('failed');
    };
    const cancel = deps.mono.setTimer(PUT_DURABLE_ATTEMPT_TIMEOUT_MS, () => {
      end(`putDurable timed out after ${String(PUT_DURABLE_ATTEMPT_TIMEOUT_MS)} ms`);
    });
    const writes = [...remaining.entries()].map(async ([key, r]) => {
      await deps.store.putDurable(r.row, r.json);
      // A write landing after its attempt timed out is not counted: a newer save may follow it.
      if (!settled) {
        remaining.delete(key);
        deps.stored.set(key, r.json);
      }
    });
    Promise.all(writes).then(
      () => {
        end(null);
      },
      (error: unknown) => {
        end(messageOf(error));
      },
    );
  };
  start(1);
};

export const createSaver = (deps: SaverDeps): Saver => {
  /** The bytes each row last stored, for the R22 skip. */
  const stored = new Map<string, string>();
  const attemptDeps: AttemptDeps = { ...deps, stored };
  let consecutiveFailures = 0;
  let lastStoredMs: number | null = null;
  let running = false;
  let pending: Pending | null = null;

  const finish = (waiters: readonly Waiter[], outcome: SaveOutcome): void => {
    for (const resolve of waiters) {
      resolve(outcome);
    }
  };

  const runNext = (): void => {
    const next = pending;
    if (running || next === null) {
      return;
    }
    pending = null;
    // Rows given as a function are encoded now, when the save starts: a held slot stamped from here
    // resolves within the save's 500 ms bound even after waiting behind another save (R6, I5).
    const rows = new Map<string, SaveRow>();
    for (const part of next.parts) {
      for (const r of typeof part === 'function' ? part() : part) {
        rows.set(keyOf(r.row), r);
      }
    }
    const changed = [...rows.values()].filter(
      (r) => next.force || stored.get(keyOf(r.row)) !== r.json,
    );
    if (changed.length === 0) {
      finish(next.waiters, { ok: true, atMs: deps.mono.now() });
      return;
    }
    running = true;
    runAttempts(attemptDeps, changed, (result) => {
      const atMs = deps.mono.now();
      const ok = result === 'stored';
      if (ok) {
        consecutiveFailures = 0;
        lastStoredMs = atMs;
      } else {
        consecutiveFailures += 1;
        deps.log.warn({ event: 'bank.save.failed', consecutiveFailures });
      }
      running = false;
      finish(next.waiters, { ok, atMs });
      runNext();
    });
  };

  return {
    save: async (rows, opts) =>
      new Promise<SaveOutcome>((resolve) => {
        // Saves waiting behind a running one merge: the newest bytes per row win, a force sticks.
        pending = {
          parts: [...(pending?.parts ?? []), rows],
          force: (pending?.force ?? false) || opts.force,
          waiters: [...(pending?.waiters ?? []), resolve],
        };
        runNext();
      }),
    health: () => ({ consecutiveFailures, lastStoredMs }),
  };
};
