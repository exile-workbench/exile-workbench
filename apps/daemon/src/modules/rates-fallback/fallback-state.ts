// The held fallback state and the job's tick (S37 R3, R7): while the configured PoE2 league has no poe.ninja table, a
// digest cycle at most every 600000 ms when a newer hour has ended, then a live exchange refresh at most every
// 600000 ms, only while the digest serves nothing and a price check missed within EXCHANGE_SERVABLE_MS. The last
// exchange refresh is persisted, so the spacing holds across a restart (ADR-0003 deferral state). R7a: a price ask
// that misses reads the exchange at once at its own priority, one shared read per league (single-flight).
import type { LeagueId, Priority } from '@exile-workbench/contracts';
import {
  EXCHANGE_SERVABLE_MS,
  fallbackRatesOf,
  type FallbackHeld,
  type FallbackRates,
  type HeldDigest,
  type HeldExchange,
} from '@exile-workbench/pricing';
import type { TickOutcome } from '@exile-workbench/workers';
import type { RatesAsk } from '../../define-module.ts';
import { hoursToAsk, type DigestOutcome } from './digest-cycle.ts';

/** R3, R7: the least time between two digest cycles (monotonic), and between two exchange refreshes (wall, persisted). */
export const CYCLE_SPACING_MS = 600_000;

/**
 * R7a: the least time between two ask-triggered reads of one league (monotonic). Two exchange requests per 120 s is
 * a twelfth of the cold seed's 1 per 5000 ms, so a league with no offers cannot spend the click budget.
 */
export const CLICK_READ_FLOOR_MS = 120_000;

/** R7a: an ask's priority, never `background`; the read runs at the first missing ask's. */
type AskPriority = Exclude<Priority, 'background'>;

/** S3's refusals before a send: the bank said no, so the tick yields instead of failing. */
const REFUSED_CAUSES = ['budget', 'stopped'] as const;

/** A cycle that held nothing: nothing published is no change, a refusal yields, a failed answer fails the tick. */
const DIGEST_STEP = {
  none: 'unchanged',
  refused: 'yielded',
  failed: 'failed',
} as const satisfies Record<Exclude<DigestOutcome, HeldDigest>, TickOutcome>;

export type FallbackDeps = {
  readonly league: () => LeagueId | null;
  /** S8's table exists for the league: the fallback stays idle. */
  readonly ninjaHasTable: (league: LeagueId) => boolean;
  /** Null = no CDN transport or no bank: no digest. */
  readonly digestCycle:
    ((heldStartMs: number | null, signal: AbortSignal) => Promise<DigestOutcome>) | null;
  /** Null = no trade2 client: no live exchange rung. */
  readonly exchange:
    | ((
        league: LeagueId,
        call: { readonly priority: Priority; readonly signal: AbortSignal },
      ) => Promise<HeldExchange>)
    | null;
  readonly wallMs: () => number;
  readonly monoMs: () => number;
  /** The wall ms of the last exchange refresh as stored, read once at creation; each refresh writes it durably first. */
  readonly exchangeAt: {
    readonly read: () => number | null;
    /** N1: a durable write; `failed` (logged by the adapter) means nothing may be sent. */
    readonly write: (ms: number) => Promise<'written' | 'failed'>;
  };
  /** The module's stop: the only signal of an ask-triggered read, so no one ask's cancel ends the shared read. */
  readonly signal: AbortSignal;
  /** S16 A16: the PoE2 league epoch; a digest hour or exchange read from before it is not servable. Absent = none. */
  readonly notBeforeMs: () => number | null;
};

export type RatesFallback = {
  readonly tick: (signal: AbortSignal) => Promise<TickOutcome>;
  /** R1: the rates of a league now; a miss (no digest table) marks the exchange as wanted (W2). */
  readonly ratesOf: (league: LeagueId) => FallbackRates;
  /**
   * R7a: settles once the league's rates are worth reading: at once when nothing is missing or the floor holds, else
   * when the shared read ends or the ask's own signal aborts (never rejects). `ratesOf` then reads the outcome.
   */
  readonly ratesNow: (ask: RatesAsk, signal: AbortSignal) => Promise<void>;
};

type Memo = {
  digest: HeldDigest | null;
  /** R7a: each league's last exchange read and its monotonic start, so one league's read never replaces another's. */
  readonly exchanges: Map<LeagueId, { readonly startMono: number; readonly held: HeldExchange }>;
  lastCycleMono: number | null;
  /** N3: the monotonic instant the next exchange refresh may run; the stored wall instant only seeds it at start. */
  exchangeDueMono: number;
  /** N2: the monotonic instant of each league's last missed price check. */
  readonly lastMissMono: Map<LeagueId, number>;
  /** R7a: the monotonic start and priority of each league's last exchange read, tick or ask (the ask floor). */
  readonly lastRead: Map<LeagueId, { readonly mono: number; readonly priority: Priority }>;
  /** R7a: the one exchange read in flight per league, the tick's or an ask's. */
  readonly flights: Map<LeagueId, Promise<ReadOutcome>>;
};

/** A read's end: what it held, or `unwritten` when N1's durable write failed and nothing was sent. */
type ReadOutcome = HeldExchange | 'unwritten';

/** C2, N3: a missing or future stored refresh counts as one at the start, so the first refresh waits the full spacing. */
const memoOf = (deps: FallbackDeps): Memo => {
  const wall = deps.wallMs();
  const stored = deps.exchangeAt.read() ?? wall;
  const waitMs = Math.min(CYCLE_SPACING_MS, Math.max(0, stored + CYCLE_SPACING_MS - wall));
  return {
    digest: null,
    exchanges: new Map(),
    lastCycleMono: null,
    exchangeDueMono: deps.monoMs() + waitMs,
    lastMissMono: new Map(),
    lastRead: new Map(),
    flights: new Map(),
  };
};

const heldOf = (memo: Readonly<Memo>, league: LeagueId): FallbackHeld => ({
  digest: memo.digest,
  exchange: memo.exchanges.get(league)?.held ?? null,
});

/** The fallback's rates of a league now, through the league epoch (S16 A16): the one read every caller makes. */
const ratesFrom = (deps: FallbackDeps, held: FallbackHeld, league: LeagueId): FallbackRates =>
  fallbackRatesOf({ ...held, notBeforeMs: deps.notBeforeMs() ?? null }, league, deps.wallMs());

const digestServes = (deps: FallbackDeps, memo: Readonly<Memo>, league: LeagueId): boolean =>
  ratesFrom(deps, { digest: memo.digest, exchange: null }, league).ok;

/** The bank's order of priorities, lowest first. */
const RANK = { background: 0, agent: 1, click: 2 } as const satisfies Record<Priority, number>;

/**
 * R7a (review W5): an ask may start a read only past its league's floor since the last read at or above its own
 * priority, so a click after a refused agent-priority read reads again at once.
 */
const underFloor = (memo: Readonly<Memo>, ask: AskRead, mono: number): boolean => {
  const last = memo.lastRead.get(ask.league);
  return (
    last !== undefined &&
    mono - last.mono < CLICK_READ_FLOOR_MS &&
    RANK[last.priority] >= RANK[ask.priority]
  );
};

/** R7a: the ask's wait ends with the read or with its own cancel, whichever is first; it never rejects. */
const untilEitherEnds = async (flight: Promise<unknown>, signal: AbortSignal): Promise<void> => {
  if (signal.aborted) {
    return;
  }
  let onAbort = (): void => undefined;
  const left = new Promise<void>((resolve) => {
    onAbort = resolve;
    signal.addEventListener('abort', onAbort, { once: true });
  });
  try {
    await Promise.race([flight, left]);
  } finally {
    signal.removeEventListener('abort', onAbort);
  }
};

const digestDue = (deps: FallbackDeps, memo: Readonly<Memo>, now: number): boolean =>
  (memo.lastCycleMono === null || now - memo.lastCycleMono >= CYCLE_SPACING_MS) &&
  hoursToAsk(deps.wallMs(), memo.digest?.hourStartMs ?? null).length > 0;

/** R7, W2: only while the digest serves nothing and a price check missed lately, at most once per spacing. */
const exchangeDue = (deps: FallbackDeps, memo: Readonly<Memo>, league: LeagueId): boolean => {
  const at = { mono: deps.monoMs() };
  const missed = memo.lastMissMono.get(league);
  // R7a: an ask-triggered read counts toward the 600000 ms too, so the tick never sends right after one.
  const lastRead = memo.lastRead.get(league)?.mono;
  return (
    missed !== undefined &&
    at.mono - missed < EXCHANGE_SERVABLE_MS &&
    at.mono >= memo.exchangeDueMono &&
    (lastRead === undefined || at.mono - lastRead >= CYCLE_SPACING_MS) &&
    !digestServes(deps, memo, league)
  );
};

const exchangeStepOf = (read: HeldExchange): TickOutcome => {
  if (read.kind === 'read') {
    return 'changed';
  }
  return REFUSED_CAUSES.some((cause) => cause === read.cause) ? 'yielded' : 'failed';
};

/** The tick's outcome from its two steps: a failure first, then a yield, then a change. */
const outcomeOf = (steps: readonly TickOutcome[]): TickOutcome =>
  (['failed', 'yielded', 'changed'] as const).find((kind) => steps.includes(kind)) ?? 'unchanged';

/** One exchange read, the tick's or an ask's: its league, priority, signal and the client call. */
type ReadSpec = {
  readonly league: LeagueId;
  readonly priority: Priority;
  readonly signal: AbortSignal;
  readonly exchange: NonNullable<FallbackDeps['exchange']>;
};

/** R7a (review W2): a read's outcome is held unless a read of a later start already holds one. */
const keep = (memo: Memo, league: LeagueId, read: { startMono: number; held: HeldExchange }) => {
  const holding = memo.exchanges.get(league);
  if (holding === undefined || holding.startMono <= read.startMono) {
    memo.exchanges.set(league, read);
  }
};

/** N1's durable write first, then the two requests; the outcome is held by `keep`. */
const readOnce = async (
  deps: FallbackDeps,
  memo: Memo,
  o: ReadSpec & { readonly startMono: number },
): Promise<ReadOutcome> => {
  const { exchange, league, priority, signal, startMono } = o;
  let held: HeldExchange;
  try {
    // Review W6: a write that throws (not the adapter's `failed`) is held as this read's failure, never a rejection.
    if ((await deps.exchangeAt.write(deps.wallMs())) === 'failed') {
      return 'unwritten';
    }
    held = await exchange(league, { priority, signal });
  } catch (error: unknown) {
    // Only a stop or a client bug lands here; the ask answers no-rates naming it.
    held = { kind: 'failed', league, cause: String(error) };
  }
  keep(memo, league, { startMono, held });
  return held;
};

/**
 * R7a (review W2): every read of a league is registered in `flights` with its start counted before the durable write,
 * so an ask arriving during the tick's write or requests joins it instead of sending a second read.
 */
const beginRead = async (deps: FallbackDeps, memo: Memo, spec: ReadSpec): Promise<ReadOutcome> => {
  const { league } = spec;
  const startMono = deps.monoMs();
  memo.lastRead.set(league, { mono: startMono, priority: spec.priority });
  // yagni: a second single-flight beside `price/single-flight.ts`; upgrade path: move `createSingleFlight` to
  // `packages/workers` with a cancel-on-last-leave option and use it here and in the price module.
  const flight = readOnce(deps, memo, { ...spec, startMono })
    .catch((error: unknown): HeldExchange => {
      // Review W6: readOnce holds its own failures; this guard only keeps a shared read from rejecting unhandled.
      const held = { kind: 'failed', league, cause: String(error) } as const;
      keep(memo, league, { startMono, held });
      return held;
    })
    .finally(() => {
      memo.flights.delete(league);
    });
  memo.flights.set(league, flight);
  return flight;
};

/** R7a: what one ask-triggered read needs: its league and its priority. */
type AskRead = { readonly league: LeagueId; readonly priority: AskPriority };

/** R7a: no poe.ninja table and no servable fallback table for the league. */
const ratesWanted = (deps: FallbackDeps, memo: Readonly<Memo>, league: LeagueId): boolean =>
  !deps.ninjaHasTable(league) && !ratesFrom(deps, heldOf(memo, league), league).ok;

/** R7a: the league's read in flight, else a new one past the floor, else none (the last outcome answers). */
const flightOf = (deps: FallbackDeps, memo: Memo, read: AskRead): Promise<ReadOutcome> | null => {
  const { league } = read;
  const running = memo.flights.get(league);
  if (running !== undefined) {
    return running;
  }
  const { exchange } = deps;
  if (exchange === null || underFloor(memo, read, deps.monoMs())) {
    return null;
  }
  // The module's stop is the shared read's only signal: no one ask's cancel ends it.
  return beginRead(deps, memo, { ...read, exchange, signal: deps.signal });
};

/** R7a: the peer's ratesNow over the fallback's memo. */
const ratesNowOf =
  (deps: FallbackDeps, memo: Memo): RatesFallback['ratesNow'] =>
  async (ask, signal) => {
    const { league } = ask;
    // PoE1 has no exchange rung: its rates are S23's stored pass alone.
    if (ask.input.game !== 'poe2' || signal.aborted || !ratesWanted(deps, memo, league)) {
      return;
    }
    const flight = flightOf(deps, memo, { league, priority: ask.agent?.priority ?? 'click' });
    if (flight !== null) {
      await untilEitherEnds(flight, signal);
    }
  };

export const createRatesFallback = (deps: FallbackDeps): RatesFallback => {
  const memo = memoOf(deps);

  const digestStep = async (signal: AbortSignal): Promise<TickOutcome> => {
    const now = deps.monoMs();
    if (deps.digestCycle === null || !digestDue(deps, memo, now)) {
      return 'unchanged';
    }
    memo.lastCycleMono = now;
    const found = await deps.digestCycle(memo.digest?.hourStartMs ?? null, signal);
    if (typeof found === 'string') {
      return DIGEST_STEP[found];
    }
    memo.digest = found;
    return 'changed';
  };

  const exchangeStep = async (league: LeagueId, signal: AbortSignal): Promise<TickOutcome> => {
    const at = { wall: deps.wallMs(), mono: deps.monoMs() };
    const { exchange } = deps;
    if (exchange === null || memo.flights.has(league) || !exchangeDue(deps, memo, league)) {
      return 'unchanged';
    }
    memo.exchangeDueMono = at.mono + CYCLE_SPACING_MS;
    const read = await beginRead(deps, memo, { league, priority: 'background', signal, exchange });
    // N1: the spacing is durable before the spend; a write that fails sends nothing.
    return read === 'unwritten' ? 'yielded' : exchangeStepOf(read);
  };

  return {
    tick: async (signal) => {
      const league = deps.league();
      if (league === null || deps.ninjaHasTable(league)) {
        return 'unchanged';
      }
      const digest = await digestStep(signal);
      signal.throwIfAborted();
      const exchange = await exchangeStep(league, signal);
      signal.throwIfAborted();
      return outcomeOf([digest, exchange]);
    },
    ratesOf: (league) => {
      if (!digestServes(deps, memo, league)) {
        memo.lastMissMono.set(league, deps.monoMs());
      }
      return ratesFrom(deps, heldOf(memo, league), league);
    },
    ratesNow: ratesNowOf(deps, memo),
  };
};
