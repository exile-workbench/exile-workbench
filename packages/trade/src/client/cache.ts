// The leagues and trade-data memory cache (S3 R26): fresh answers from memory, one shared read per key.
import { challengeLeagueOf, type Result } from '@exile-workbench/contracts';
import type { MonotonicClock } from '../bank/types.ts';
import { abortedFailure } from './send.ts';
import type { ArchiveRef, CallInput, ClientError, ClientResult, TradeDataName } from './types.ts';

/** R26: an answer younger than this on the monotonic clock is served with no request. */
export const MEMO_FRESH_MS = 3_600_000;

/**
 * R26 (amendment of 10.12.2026): a leagues answer that lists no challenge league is fresh this long, so a league GGG
 * opens shows within one watch read (S16 A1) instead of within the hour.
 */
const MEMO_FRESH_NO_CHALLENGE_MS = 300_000;

/** A leagues answer's freshness from its ids in GGG's order: S16 A2's `challengeLeagueOf` decides. */
export const leaguesFreshMs = (ids: readonly string[]): number =>
  challengeLeagueOf(ids) === null ? MEMO_FRESH_NO_CHALLENGE_MS : MEMO_FRESH_MS;

/** The keys R26 caches, all in family `trade-data`. */
export type MemoKey = 'leagues' | TradeDataName;

/** One read: `sendOne`'s outcome narrowed to what the cache keeps. */
export type MemoReadOutcome<A> = {
  readonly result: Result<A, ClientError>;
  readonly archived: ArchiveRef | null;
};

/** The read of one key under the cache's own signal, with the first waiting caller's priority and origin. */
export type MemoRead<K extends MemoKey, A> = (
  key: K,
  call: CallInput,
) => Promise<MemoReadOutcome<A>>;

/** R26: the held answer, its age and the failed read beside it (`Trade2LeaguesResult`, `Trade2DataResult`). */
type MemoAnswer<A> = {
  readonly answer: A;
  readonly ageMs: number;
  readonly lastError: ClientError | null;
};

export type MemoCache<K extends MemoKey, A> = {
  /**
   * `archived` is the read's ref on a fresh read, `null` on a memory hit or a caller's abort. `reread` skips the
   * memory: the call joins or starts a read (S16 R38's refused switch).
   */
  get: (
    key: K,
    input: CallInput,
    options?: { readonly reread: boolean },
  ) => Promise<ClientResult<MemoAnswer<A>>>;
};

type Held<A> = { readonly answer: A; readonly atMs: number };

/** One shared read: its own signal, the waiters still on it and the priority it was asked with. */
type Flight<A> = {
  readonly read: Promise<MemoReadOutcome<A>>;
  readonly priority: CallInput['priority'];
  readonly join: () => void;
  /** The last waiter to leave cancels the read. */
  readonly leave: (reason: unknown) => void;
};

/** The shared read, or `null` on the caller's own abort; the last waiter to leave cancels the read (R16). */
const awaitOrAbort = async <A>(
  flight: Flight<A>,
  signal: AbortSignal,
): Promise<MemoReadOutcome<A> | null> => {
  const { read } = flight;
  flight.join();
  return new Promise((resolve, reject) => {
    const onAbort = (): void => {
      flight.leave(signal.reason);
      resolve(null);
    };
    signal.addEventListener('abort', onAbort, { once: true });
    read.then(
      (outcome) => {
        signal.removeEventListener('abort', onAbort);
        resolve(outcome);
      },
      (error: unknown) => {
        signal.removeEventListener('abort', onAbort);
        reject(error instanceof Error ? error : new Error('memo read failed'));
      },
    );
  });
};

/** A read under its own signal: one caller's abort never cancels it while another still waits. */
const newFlight = <A>(
  priority: CallInput['priority'],
  start: (signal: AbortSignal) => Promise<MemoReadOutcome<A>>,
): Flight<A> => {
  const controller = new AbortController();
  let waiters = 0;
  return {
    read: start(controller.signal),
    priority,
    join: () => {
      waiters += 1;
    },
    leave: (reason) => {
      waiters -= 1;
      if (waiters === 0) {
        // S27 R17a: the last waiter's reason, so a stop reads as one at the transport.
        controller.abort(reason);
      }
    },
  };
};

/** A read's outcome as the caller's answer: a failure keeps the last good answer beside it (R26). */
const answerOf = <A>(
  outcome: MemoReadOutcome<A>,
  kept: Held<A> | undefined,
  nowMs: number,
): ClientResult<MemoAnswer<A>> => {
  if (outcome.result.ok) {
    return {
      ok: true,
      value: { answer: outcome.result.value, ageMs: 0, lastError: null },
      archived: outcome.archived,
    };
  }
  if (kept === undefined) {
    return { ok: false, error: outcome.result.error, archived: outcome.archived };
  }
  return {
    ok: true,
    value: { answer: kept.answer, ageMs: nowMs - kept.atMs, lastError: outcome.result.error },
    archived: outcome.archived,
  };
};

/**
 * One cache for the keys of one answer type: the facade makes one for `leagues` and one for
 * `stats`/`items`, so each answer keeps its own S1 type.
 */
export const createMemoCache = <K extends MemoKey, A>(deps: {
  readonly clock: MonotonicClock;
  readonly read: MemoRead<K, A>;
  /** How long a held answer is served with no request; absent = MEMO_FRESH_MS for every answer. */
  readonly freshMs?: (answer: A) => number;
}): MemoCache<K, A> => {
  const freshMsOf = deps.freshMs ?? ((): number => MEMO_FRESH_MS);
  const held = new Map<K, Held<A>>();
  const inFlight = new Map<K, Flight<A>>();

  const startRead = (key: K, input: CallInput): Flight<A> => {
    const flight = newFlight(input.priority, async (signal) =>
      deps
        .read(key, { priority: input.priority, origin: input.origin, signal })
        .then((outcome) => {
          if (outcome.result.ok) {
            held.set(key, { answer: outcome.result.value, atMs: deps.clock.now() });
          }
          return outcome;
        })
        .finally(() => {
          if (inFlight.get(key) === flight) {
            inFlight.delete(key);
          }
        }),
    );
    inFlight.set(key, flight);
    return flight;
  };

  /** R21: a click never rides on a non-click read, which the archive gate may refuse. */
  const flightFor = (key: K, input: CallInput): Flight<A> => {
    const shared = inFlight.get(key);
    const joinable =
      shared !== undefined && (input.priority !== 'click' || shared.priority === 'click');
    return joinable ? shared : startRead(key, input);
  };

  const freshHit = (key: K): ClientResult<MemoAnswer<A>> | null => {
    const kept = held.get(key);
    if (kept === undefined || inFlight.has(key)) {
      return null;
    }
    const ageMs = deps.clock.now() - kept.atMs;
    return ageMs < freshMsOf(kept.answer)
      ? { ok: true, value: { answer: kept.answer, ageMs, lastError: null }, archived: null }
      : null;
  };

  return {
    get: async (key, input, options) => {
      const hit = options?.reread === true ? null : freshHit(key);
      if (hit !== null) {
        return hit;
      }
      // R16: an abort before the call asks no grant and starts no read.
      if (input.signal.aborted) {
        return { ok: false, error: abortedFailure('aborted before the call'), archived: null };
      }
      const outcome = await awaitOrAbort(flightFor(key, input), input.signal);
      return outcome === null
        ? { ok: false, error: abortedFailure('aborted while waiting'), archived: null }
        : answerOf(outcome, held.get(key), deps.clock.now());
    },
  };
};
