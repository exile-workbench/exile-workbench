// A paid ask: the 48 h cache, then the single-flight entry of (game, league, rung0Hash) around the pricing run's runPricing, each call recorded once; the last caller's hang-up cancels the run.
import {
  itemHash,
  PRICE_RUN_VERSION,
  type LeagueId,
  type PriceAnswer,
  type PriceRequest,
  type PriceRun,
  type Result,
  type Spend,
} from '@exile-workbench/contracts';
import {
  rulesVersionOf,
  showPrice,
  type Poe2TierTable,
  type PricingInput,
  type PseudoTables,
  type RunContext,
  type runPricing,
} from '@exile-workbench/pricing';
import type { Pricing, Store } from '@exile-workbench/store';
import type { Trade2Client } from '@exile-workbench/trade';
import type { Clock } from '../../adapters/clock.ts';
import type { Peers } from '../../define-module.ts';
import * as agentAsk from './agent-ask.ts';
import { ownAccountsKey } from './cache-key.ts';
import { recordedAcrossEpoch, servableRunOf } from './cached-run.ts';
import {
  marketNow,
  pageProgressOf,
  poe1ContextOf,
  liquidityOf,
  type RunLiquidity,
} from './market.ts';
import type { Poe1PaidDeps } from '../../poe1-run-parts.ts';
import { withWarningsAfter } from '../../price-warnings.ts';
import {
  createProgressBoard,
  silentProgress,
  type FlightProgress,
  type ProgressDeps,
} from './progress.ts';
import {
  drawOnce,
  recordGone,
  recordHungUp,
  spentOf,
  tradeDeps,
  withoutWithdrawn,
} from './cancel.ts';
import { refusalReply, TRADE_OFF_TEXT, type RefusalReply } from './refusal.ts';
import { freshAnswer, refusedRowOf, repeatedAnswer } from './partial.ts';
import { createSingleFlight, LEFT } from './single-flight.ts';
import { leagueRefusal, type ListedLeagues } from './unlisted-league.ts';

// The origin of the overlay's asks: every trade call's, and a row's when no door is named.
const ORIGIN = 'overlay';
/** The panel's window: 48 h. */
const CACHE_WINDOW_MS = 172_800_000;
const MINUTE_MS = 60_000;
/** The bank's least gate after a GGG 429. */
const MIN_GATE_MS = 1000;
const STORE_DOWN = 'the price store is unavailable';

/** What every ask record needs: the store's write and the wall clock. */
export type Recorder = {
  readonly recordAsk: Pricing['recordAsk'];
  readonly nowMs: () => number;
};

/**
 * One call: its item text, the league it is priced in, and the door that asked (`panel`, `quick`), the row's origin;
 * absent = `overlay`. The trade calls keep the overlay's origin for the bank.
 */
export type AskCall = {
  readonly itemText: string;
  readonly league: LeagueId | null;
  readonly origin?: 'panel' | 'quick' | 'agent';
};

const originOf = (call: AskCall): string => call.origin ?? ORIGIN;

type Recorded = ReturnType<Pricing['recordAsk']>;

const NOTHING = { searches: 0, fetches: 0 } as const satisfies Spend;

/** A refused call: the store keeps its steps when it spent something, NULL when it spent nothing. */
export const recordRefused = async (
  rec: Recorder,
  call: AskCall,
  refused: {
    readonly reason: string;
    readonly spend?: Spend;
    readonly steps?: PriceRun['steps'];
    readonly rung0Hash?: string;
  },
): Recorded => {
  const spend = refused.spend ?? NOTHING;
  return rec.recordAsk({
    kind: 'refused',
    ts: rec.nowMs(),
    runId: null,
    replayOf: null,
    league: call.league,
    origin: originOf(call),
    itemHash: itemHash(call.itemText),
    itemText: call.itemText,
    rung0Hash: refused.rung0Hash ?? null,
    category: null,
    status: null,
    answer: spentOf(spend) ? JSON.stringify({ steps: refused.steps ?? [] }) : null,
    answerV: null,
    refusal: refused.reason,
    searches: spend.searches,
    fetches: spend.fetches,
    // A refused row carries no cache key.
    rulesV: null,
    ownKey: null,
  });
};

/** A run, its canonical PriceRun stored whole. */
export const recordRun = async (
  rec: Recorder,
  call: AskCall,
  ran: {
    readonly run: PriceRun;
    readonly rung0Hash: string | null;
    readonly category: string | null;
    /** The own-accounts key the run used, null for a run no own-accounts list keyed. */
    readonly ownKey: string | null;
  },
): Recorded => {
  const { run } = ran;
  return rec.recordAsk({
    kind: 'run',
    ts: rec.nowMs(),
    runId: run.runId,
    replayOf: null,
    league: run.league,
    origin: originOf(call),
    itemHash: itemHash(call.itemText),
    itemText: call.itemText,
    rung0Hash: ran.rung0Hash,
    category: ran.category,
    status: run.status,
    answer: JSON.stringify(run),
    answerV: PRICE_RUN_VERSION,
    refusal: null,
    searches: run.spend.searches,
    fetches: run.spend.fetches,
    rulesV: rulesVersionOf(run.game),
    ownKey: ran.ownKey,
  });
};

export type PaidAskDeps = Recorder & {
  readonly cachedAnswer: Pricing['cachedAnswer'];
  /** The pricing run's storeWritable, read once per run. */
  readonly health: Store['health'];
  /** The pricing run's depth table, null when unreadable. */
  readonly tierTable: () => Poe2TierTable | null;
  /** The game data's pseudo tables, null when they did not narrow (the run reads no pseudo total). */
  readonly pseudoTables: () => PseudoTables | null;
  readonly ninja: Peers['ninja'];
  /** PoE2 rates when the ninja module has none. Absent = no rates-fallback module. */
  readonly ratesFallback?: Peers['ratesFallback'];
  /** The trade client's facade (the game's client). Absent = the trade module is off: a paid run answers `session-refused`. */
  readonly trade2: TradeCalls | undefined;
  readonly bankStatus: Peers['bankStatus'];
  /** The trade section's ownAccounts: the pricing run leaves their listings out. */
  readonly ownAccounts: () => readonly string[];
  readonly clock: Pick<Clock, 'sleep' | 'runId'>;
  /** The daemon's stop signal, never the request's; the flight's own cancel is added to it. */
  readonly signal: AbortSignal;
  /** The pricing run's driver, injected so the module test can count its runs. */
  readonly runPricing: typeof runPricing;
  /**
   * The learned liquidity of the run's league and category, read once per run. Absent = no liquidity module.
   */
  readonly liquidity?: RunLiquidity;
  /** The drain's trigger after a run row recorded Ok; synchronous, never awaited by the answer. */
  readonly learned?: () => void;
  /** The one line of a run cancelled because its last caller left. */
  readonly info: (fields: object, msg: string) => void;
  /** The `price.progress` telemetry and its failure line. Absent = no frame is published. */
  readonly progress?: ProgressDeps;
  /** A PoE1 ask's own tables, body builder and stored-pass market; absent = PoE2 (the ninja module's ninja peer). */
  readonly poe1?: Poe1PaidDeps;
  /** The trade site's league list, read only to name an unlisted league in a `trade-error`; absent = never read. */
  readonly listedLeagues?: ListedLeagues;
  /** Wall ms the game's league list last changed, null with none: a run stored before it is no hit. */
  readonly leagueEpochMs?: () => number | null;
};

/** The trade calls a run makes (PoE1's client offers these two as PoE2's does). */
type TradeCalls = Pick<Trade2Client, 'search' | 'fetch'>;

/** The run context's pseudoTables member, none when the game data answers null. */
const pseudoTablesOf = (deps: PaidAskDeps): Pick<RunContext, 'pseudoTables'> => {
  const tables = deps.pseudoTables();
  return tables === null ? {} : { pseudoTables: tables };
};

/** The unit asked, of either game's branch (PoE1 chaos or divine). */
type UnitAsked = PriceRequest['unit'];

export type PaidAsk = AskCall & {
  readonly league: LeagueId;
  readonly unit: UnitAsked;
  readonly refresh: boolean;
  readonly input: PricingInput;
  readonly rung0Hash: string;
  /** The request's hang-up: read before the ask joins or starts its flight, then held by the flight's waiter. */
  readonly gone: AbortSignal;
  /** The ask's `x-ew-ask` id; absent = the ask gets no progress frame. */
  readonly askId?: string;
  /** The agent door's call options; absent = the overlay's ask, byte for byte. */
  readonly agent?: agentAsk.AgentAsk;
  /** (`partial.ts`): the lines the price ignores; no cache read, a refusal row, marked partial. */
  readonly ignored?: readonly string[];
};

/** The caller left before its run started: nothing to send, its `hung_up` row is written. */
export const HUNG_UP = 'hung-up';

type Ran = Result<PriceRun, RefusalReply>;
/** A flight's outcome: the cancelled run answers HUNG_UP, read by no caller. */
type Flown = Result<PriceRun, RefusalReply | typeof HUNG_UP>;

const fail = async (
  deps: PaidAskDeps,
  ask: PaidAsk,
  reply: RefusalReply,
): Promise<Result<never, RefusalReply>> => {
  await recordRefused(deps, ask, { reason: reply.body.reason, rung0Hash: ask.rung0Hash });
  return { ok: false, error: reply };
};

/** The one own-accounts list a paid ask reads: its cache key and its run's context. */
type Owned = { readonly accounts: readonly string[]; readonly key: string };

/** The run context's members read once per run, the market's apart. */
const contextOf = (
  deps: PaidAskDeps,
  ask: PaidAsk,
  owned: Owned,
): Omit<RunContext, 'rates' | 'ninja' | 'rng'> => ({
  tierTable: deps.tierTable(),
  ...pseudoTablesOf(deps),
  ...poe1ContextOf(deps.poe1),
  // Every listed account is own. The list the ask read once, never a second read.
  ownAccounts: owned.accounts,
  nowMs: deps.nowMs(),
  storeWritable: deps.health().writable,
  ...liquidityOf(deps.liquidity, ask.league, ask.input.item.category),
  ...agentAsk.paceOf(ask.agent),
});

/**
 * The one run of a flight: the pricing run with this run's context, recorded before the flight settles. Its signal is the
 * daemon's stop or the `cancel`; the stop wins when both aborted.
 */
const paidRun = async (
  deps: PaidAskDeps,
  ask: PaidAsk,
  run: {
    readonly trade2: TradeCalls;
    readonly owned: Owned;
    readonly cancel: AbortSignal;
    readonly progress: FlightProgress;
  },
): Promise<Flown> => {
  const { trade2, owned, cancel, progress } = run;
  const market = await marketNow(deps, ask, { cancel, fail, origin: originOf(ask) });
  if (!market.ok) {
    return market.answer;
  }
  const { view, rates, priceExchange, warnings } = market.value;
  const trade = tradeDeps(agentAsk.atPriority(trade2, ask.agent), {
    league: ask.league,
    stop: deps.signal,
    origin: ask.agent?.tradeOrigin ?? ORIGIN,
    hooks: progress.hooksFor,
  });
  const drawn = drawOnce(deps.clock.runId);
  const signal = AbortSignal.any([deps.signal, cancel]);
  const raw = await deps.runPricing(
    ask.input,
    {
      ...contextOf(deps, ask, owned),
      rates,
      ninja: view,
      rng: drawn.rng,
    },
    {
      ...trade.deps,
      delay: deps.clock.sleep,
      gateMs: (family) =>
        Math.max(MIN_GATE_MS, deps.bankStatus()?.families[family]?.gatedMs ?? MIN_GATE_MS),
      priceExchange,
      // A page's provisional feeds the progress only; the trade client already archives every page and the overlay shows no tape.
      ...pageProgressOf(progress, {
        game: ask.input.game,
        unit: ask.unit,
        rates,
        nowMs: deps.nowMs,
        ownAccounts: owned.accounts,
      }),
      onStep: () => undefined,
      signal,
    },
  );
  // A cancelled run counts only what the trade client sent, whether it ends client-gone or, stopped after, `stopping`.
  const kept = cancel.aborted ? withoutWithdrawn(raw, trade.withdrawn) : raw;
  const ran = withWarningsAfter(kept, warnings);
  // Once cancelled, never a `run` row: a stop that landed after the cancel keeps only a refusal as `stopping`.
  if (cancel.aborted && (ran.ok || !deps.signal.aborted)) {
    const gone = { ...ask, origin: originOf(ask), category: ask.input.item.category };
    await recordGone(deps, gone, { ran, runId: drawn.id() });
    return { ok: false, error: HUNG_UP };
  }
  return settle(deps, ask, { ran, ownKey: owned.key, signal });
};

/** The pricing run's outcome of one run and the own-accounts key it used. */
type Outcome = { readonly ran: Awaited<ReturnType<typeof runPricing>>; readonly ownKey: string };

/** Writes the pricing run's outcome as its row; a run row written Ok wakes the drain. */
const recordOutcome = async (
  deps: PaidAskDeps,
  ask: PaidAsk,
  outcome: Outcome,
): ReturnType<typeof recordRun> => {
  const { ran } = outcome;
  // A partial run is never a run row (no cache hit, no learning, no history reads it as a price).
  const run = ran.ok && ask.ignored === undefined ? ran.value : null;
  const recorded =
    run === null
      ? await recordRefused(deps, ask, refusedRowOf(ran, ask.rung0Hash))
      : await recordRun(deps, ask, {
          run,
          rung0Hash: ask.rung0Hash,
          category: ask.input.item.category,
          ownKey: outcome.ownKey,
        });
  if (run !== null && recorded.ok) {
    // The drain learns this row on its own; the answer never waits for it.
    deps.learned?.();
  }
  return recorded;
};

/** Records the pricing run's outcome once. A call that spent nothing and whose row failed refuses `store-unavailable`. */
const settle = async (
  deps: PaidAskDeps,
  ask: PaidAsk,
  outcome: Outcome & { readonly signal: AbortSignal },
): Promise<Ran> => {
  const { ran, signal } = outcome;
  const recorded = await recordOutcome(deps, ask, outcome);
  const spend = ran.ok ? ran.value.spend : ran.error.spend;
  // A paid answer is answered even when its row failed: the store holds it in memory.
  if (!recorded.ok && !spentOf(spend)) {
    return { ok: false, error: refusalReply('store-unavailable', STORE_DOWN) };
  }
  if (ran.ok) {
    return ran;
  }
  const { kind, error, retryAfterMs } = ran.error;
  const paid = spentOf(spend) ? spend : undefined;
  // The league read ends with the run (its signal), never holding a flight whose caller left.
  const why = await leagueRefusal(deps.listedLeagues, agentAsk.asked(ask, { kind, error, signal }));
  return { ok: false, error: refusalReply(why.kind, why.error, { retryAfterMs, spend: paid }) };
};

/** A hit answers the stored run as `cached`, recorded as a replay of its row. */
const cachedReply = async (
  deps: PaidAskDeps,
  ask: PaidAsk,
  owned: Owned,
): Promise<Result<PriceAnswer, RefusalReply> | null> => {
  // A hit needs the same pricing rules and the same own-accounts list.
  const hit = deps.cachedAnswer({
    league: ask.league,
    rung0Hash: ask.rung0Hash,
    windowMs: agentAsk.cacheWindowMs(ask.agent, CACHE_WINDOW_MS),
    rulesV: rulesVersionOf(ask.input.game),
    ownKey: owned.key,
  });
  if (!hit.ok) {
    // A read error is never a miss.
    return fail(deps, ask, refusalReply('store-unavailable', STORE_DOWN));
  }
  const cached = servableRunOf(hit.value, deps, ask);
  if (cached.kind === 'miss') {
    return null;
  }
  if (cached.kind === 'unreadable') {
    return fail(deps, ask, refusalReply('store-unavailable', 'the cached answer does not parse'));
  }
  const { run, stored } = cached;

  const recorded = await deps.recordAsk({
    kind: 'replay',
    ts: deps.nowMs(),
    runId: run.runId,
    replayOf: stored.rowId,
    league: ask.league,
    origin: originOf(ask),
    itemHash: itemHash(ask.itemText),
    itemText: ask.itemText,
    rung0Hash: ask.rung0Hash,
    category: ask.input.item.category,
    status: run.status,
    answer: null,
    answerV: null,
    refusal: null,
    searches: 0,
    fetches: 0,
    // The asking call's version and key.
    rulesV: rulesVersionOf(ask.input.game),
    ownKey: owned.key,
  });
  // A replay spent nothing: an unrecorded one refuses, unless the hit is a paid answer the store holds in memory.
  if (!recorded.ok && !stored.fromMemory) {
    return { ok: false, error: refusalReply('store-unavailable', STORE_DOWN) };
  }
  const ageMinutes = Math.max(0, Math.floor((deps.nowMs() - stored.ts) / MINUTE_MS));
  const shown = showPrice(run, ask.unit, ask.input.game);
  // The answer names the origin of the stored check it repeats.
  const answer = { ageMinutes, shown, cachedFrom: stored.origin } as const;
  return { ok: true, value: repeatedAnswer(run, answer, ask.input) };
};

/** The flight's door: the trade module on and the caller still there, else its refusal or its `hung_up` row. */
const beforeFlight = async (
  deps: PaidAskDeps,
  ask: PaidAsk,
): Promise<Result<TradeCalls, RefusalReply | typeof HUNG_UP>> => {
  if (deps.trade2 === undefined) {
    return fail(deps, ask, refusalReply('session-refused', TRADE_OFF_TEXT));
  }
  if (ask.gone.aborted) {
    // Nobody reads the answer: a failed row has no one to refuse to.
    await recordHungUp(deps, { ...ask, origin: originOf(ask) });
    return { ok: false, error: HUNG_UP };
  }
  return { ok: true, value: deps.trade2 };
};

/** A flight's outcome as the caller's answer: HUNG_UP for a caller that left, else the run or its refusal. */
const answerOf = (
  ran: Flown | typeof LEFT,
  ask: Pick<PaidAsk, 'unit' | 'input' | 'ignored'>,
): Result<PriceAnswer, RefusalReply | typeof HUNG_UP> => {
  if (ran === LEFT) {
    return { ok: false, error: HUNG_UP };
  }
  if (!ran.ok) {
    return ran;
  }
  const shown = showPrice(ran.value, ask.unit, ask.input.game);
  return { ok: true, value: freshAnswer(ran.value, shown, ask) };
};

/** The cache (unless `refresh`), then one pricing run per (league, rung0Hash) in flight, its answer shared. */
export const createPaidAsk = (
  deps: PaidAskDeps,
): ((ask: PaidAsk) => Promise<Result<PriceAnswer, RefusalReply | typeof HUNG_UP>>) => {
  const flights = createSingleFlight<Flown>();
  const board = createProgressBoard(deps.progress ?? silentProgress(), deps.nowMs);
  return async (ask) => {
    // One read of ownAccounts per ask, before the cache, for the key and the run alike.
    const accounts = deps.ownAccounts();
    const owned: Owned = { accounts, key: ownAccountsKey(accounts) };
    // A partial ask's hash is its own and never stored as a run: it never hits, so it reads nothing.
    if (agentAsk.readsCache(ask) && ask.ignored === undefined) {
      const cached = await cachedReply(deps, ask, owned);
      if (cached !== null) {
        return cached;
      }
    }
    const startable = await beforeFlight(deps, ask);
    if (!startable.ok) {
      return startable;
    }
    const trade2 = startable.value;
    // The caller waits with its hang-up; the last one gone cancels the run, a caller that left gets HUNG_UP.
    // The ask listens to its flight's progress from before it joins until it has its answer or left.
    // The flight key is (game, league, rung0Hash). A run its epoch moved under records at its start.
    const key = JSON.stringify([ask.input.game, ask.league, ask.rung0Hash]);
    const ran = await board.fly({ flights, key, ask }, async (cancel, progress) =>
      paidRun(recordedAcrossEpoch(deps), ask, { trade2, owned, cancel, progress }),
    );
    return answerOf(ran, ask);
  };
};
