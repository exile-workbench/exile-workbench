// The cold start (S12b R5, R12, E-S12b-17): the listing JSON from its archived fetch record, S19's buildListingInput,
// S4's full ladder through the module's background trade adapter, one price_checks row with its runs row.
import {
  itemHash,
  parseJsonText,
  PRICE_RUN_VERSION,
  type LeagueId,
  type PriceRun,
  type Result,
} from '@exile-workbench/contracts';
import {
  LISTING_INPUT_VERSION,
  type ListingRefusal,
  type Rung0Outcome,
  type TradeOptions,
} from '@exile-workbench/game-data';
import {
  rulesVersionOf,
  repriceVerdict,
  type LiquidityView,
  type Poe2TierTable,
  type PricingDeps,
  type PricingInput,
  type PseudoTables,
  type RunContext,
  type runPricing,
} from '@exile-workbench/pricing';
import type { OwnListing, Pricing } from '@exile-workbench/store';
import type { Peers } from '../../define-module.ts';
import type { Poe1PaidDeps } from '../../poe1-run-parts.ts';
import { withWarningsAfter } from '../../price-warnings.ts';
import { ownAccountsKey } from './own-key.ts';
import { MAX_PASS_MISSES, passGapOf } from './pass-gap.ts';
import { messageOf, missed, type PassResult } from './pass.ts';
import { ROW_ORIGIN } from './replay-pass.ts';
import { unjudgedOf, type Refused, type RefusedReason } from './refused.ts';
import type { MarketWatchPorts } from './store-adapter.ts';

export type ColdStartDeps = {
  /** S28 R4: the row's origin, absent = ROW_ORIGIN. */
  readonly origin?: string;
  /** S28 R4: a PoE1 run's stored-pass market, tables and body builder; absent = PoE2's ninja peer and tier table. */
  readonly poe1?: Poe1PaidDeps;
  readonly ports: Pick<
    MarketWatchPorts,
    'archiveRead' | 'record' | 'passTail' | 'buildListingInput'
  >;
  readonly trade: Pick<PricingDeps, 'search' | 'fetch' | 'delay' | 'gateMs' | 'signal'>;
  readonly league: LeagueId;
  readonly tradeOptions: TradeOptions;
  /** Read by a PoE2 run only: the PoE1 job hands none. */
  readonly ninja?: Pick<NonNullable<Peers['ninja']>, 'view' | 'rateTableOf' | 'priceExchange'>;
  readonly tierTable: () => Poe2TierTable | null;
  /** S13 R39: as the price module, null when game data holds none. */
  readonly pseudoTables: () => PseudoTables | null;
  /** X58: read per call. */
  readonly ownAccounts: () => readonly string[];
  readonly nowMs: () => number;
  readonly runId: () => string;
  /** S12b R19: since when the ask has sat at or under the low (under-low.ts), null for no streak. */
  readonly underLowSinceMs: number | null;
  /** S19 D18: how often the listing has waited for a complete poe.ninja pass; absent = never (PoE1 waits for none). */
  readonly passMisses?: number;
  readonly storeWritable: () => boolean;
  /** R18: the searches the bank had room for when the pass started; absent = S4's own budgets. */
  readonly maxSearches?: number;
  readonly logger: {
    readonly warn: (obj: Readonly<Record<string, unknown>>, msg: string) => void;
  };
  /** S4's driver, injected so the tests run it over S4's scripted market. */
  readonly runPricing: typeof runPricing;
  /** S13 R21: the learned liquidity of the run's league and category, as the price module reads it. Absent = the M1 path. */
  readonly liquidity?: (
    league: string,
    category: string | null,
  ) => { readonly view: LiquidityView } | { readonly unreadable: string };
};

/** S13 R21, R23: the run context's liquidity members from one read, as the price module's `liquidityOf`. */
const liquidityOf = (
  deps: ColdStartDeps,
  category: string | null,
): Pick<RunContext, 'liquidity' | 'liquidityError'> => {
  if (deps.liquidity === undefined) {
    return {};
  }
  const read = deps.liquidity(deps.league, category);
  return 'view' in read
    ? { liquidity: read.view }
    : { liquidity: null, liquidityError: read.unreadable };
};

type CheckRecord = Parameters<Pricing['recordMarketWatchRun']>[0];

const isObject = (v: unknown): v is Readonly<Record<string, unknown>> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** A top-level member of a JSON object text, undefined when the text is no object. */
const memberOf = (text: string, key: string): unknown => {
  const parsed = parseJsonText(text);
  return parsed.ok && isObject(parsed.value) ? parsed.value[key] : undefined;
};

/** The archived fetch record's `result[index]`: the listing object, its `item` JSON text verbatim (GGG writes it compact). */
export const listingOfRecord = (
  line: string,
  index: number,
): Result<{ readonly listing: unknown; readonly itemText: string }, string> => {
  const body = memberOf(line, 'body');
  if (typeof body !== 'string') {
    return { ok: false, error: 'the archive record holds no body' };
  }
  const result = memberOf(body, 'result');
  const items: readonly unknown[] = Array.isArray(result) ? result : [];
  const listing: unknown = items[index];
  if (!isObject(listing) || !isObject(listing['item'])) {
    return { ok: false, error: `the archive record holds no listing at result ${String(index)}` };
  }
  return { ok: true, value: { listing, itemText: JSON.stringify(listing['item']) } };
};

const baseRow = (
  deps: ColdStartDeps,
  itemText: string,
  nowMs: number,
): Omit<
  CheckRecord,
  | 'kind'
  | 'runId'
  | 'rung0Hash'
  | 'category'
  | 'status'
  | 'answer'
  | 'answerV'
  | 'refusal'
  | 'searches'
  | 'fetches'
  | 'rulesV'
> => ({
  ts: nowMs,
  replayOf: null,
  league: deps.league,
  origin: deps.origin ?? ROW_ORIGIN,
  itemHash: itemHash(itemText),
  itemText,
  ownKey: ownAccountsKey(deps.ownAccounts()),
});

/** R5: a refusal of buildListingInput writes a refused row and a runs row with a null status. */
const writeRefused = async (
  listing: OwnListing,
  deps: ColdStartDeps,
  refused: {
    readonly itemText: string;
    readonly reason: RefusedReason;
    /** Logged only: the row keeps the reason (S19 R15). */
    readonly error: string;
  },
): Promise<PassResult> => {
  deps.logger.warn(
    { listingId: listing.listingId, refusal: refused.reason, error: refused.error },
    'market-watch: the price check refused a listing',
  );
  const nowMs = deps.nowMs();
  const recorded = await deps.ports.record(
    {
      ...baseRow(deps, refused.itemText, nowMs),
      kind: 'refused',
      runId: null,
      rung0Hash: null,
      category: null,
      status: null,
      answer: null,
      answerV: null,
      refusal: refused.reason,
      searches: 0,
      fetches: 0,
      rulesV: LISTING_INPUT_VERSION,
      ownKey: null,
    },
    deps.ports.passTail({
      run: {
        ts: nowMs,
        league: deps.league,
        listingId: listing.listingId,
        kind: 'cold-start',
        status: null,
        verdict: null,
      },
      vanish: null,
    }),
  );
  return recorded.ok
    ? { kind: 'wrote', pass: 'cold-start', verdict: null, vanished: 0 }
    : { kind: 'refused-write', detail: `${recorded.error.code}: ${recorded.error.detail}` };
};

const writeRun = async (
  listing: OwnListing,
  deps: ColdStartDeps,
  ran: {
    readonly run: PriceRun;
    readonly itemText: string;
    readonly rung0Hash: string;
    readonly category: string | null;
  },
): Promise<PassResult> => {
  const { run } = ran;
  const nowMs = deps.nowMs();
  const verdict = repriceVerdict({
    run,
    ask: listing.ask,
    underLowSinceMs: deps.underLowSinceMs,
    nowMs,
  });
  const recorded = await deps.ports.record(
    {
      ...baseRow(deps, ran.itemText, nowMs),
      kind: 'run',
      runId: run.runId,
      rung0Hash: ran.rung0Hash,
      category: ran.category,
      status: run.status,
      answer: JSON.stringify(run),
      answerV: PRICE_RUN_VERSION,
      refusal: null,
      searches: run.spend.searches,
      fetches: run.spend.fetches,
      rulesV: rulesVersionOf(run.game),
    },
    deps.ports.passTail({
      run: {
        ts: nowMs,
        league: deps.league,
        listingId: listing.listingId,
        kind: 'cold-start',
        status: run.status,
        verdict: verdict.action,
      },
      vanish: null,
    }),
  );
  return recorded.ok
    ? { kind: 'wrote', pass: 'cold-start', verdict: verdict.action, vanished: 0 }
    : { kind: 'refused-write', detail: `${recorded.error.code}: ${recorded.error.detail}` };
};

/** The archived listing: its object for buildListingInput and its item JSON text, or the archive miss. */
const readListing = async (
  listing: OwnListing,
  deps: ColdStartDeps,
): Promise<Result<{ readonly listing: unknown; readonly itemText: string }, PassResult>> => {
  if (listing.ask === null) {
    return { ok: false, error: missed('archive', 'the listing holds no archived ask') };
  }
  const line = await deps.ports.archiveRead(listing.ask.archive);
  if (!line.ok) {
    return { ok: false, error: missed('archive', `${line.error.code}: ${line.error.detail}`) };
  }
  const read = listingOfRecord(line.value, listing.ask.resultIndex);
  return read.ok ? read : { ok: false, error: missed('archive', read.error) };
};

/** What a run reads of its game's market: the poe.ninja view, its rates, the exchange step and the depth tables. */
type RunMarket = {
  readonly context: Pick<
    RunContext,
    'rates' | 'ninja' | 'tierTable' | 'poe1TierTable' | 'poe1Request'
  >;
  readonly priceExchange: PricingDeps['priceExchange'];
  /** ADR-0011's old-pass warning of a PoE1 run, as the price module adds it. */
  readonly warnings: readonly string[];
};

const poe2MarketOf = (deps: ColdStartDeps): RunMarket | null => {
  const { ninja } = deps;
  if (ninja === undefined) {
    return null;
  }
  const view = ninja.view(deps.league);
  const rates = ninja.rateTableOf(view);
  return rates === null
    ? null
    : {
        context: { rates, ninja: view, tierTable: deps.tierTable() },
        priceExchange: ninja.priceExchange,
        warnings: [],
      };
};

/** S28 R4: the PoE1 price route's parts; with no stored pass the run has no rates. */
const poe1MarketOf = (
  deps: ColdStartDeps,
  poe1: Poe1PaidDeps,
  mode: PricingInput['mode'],
): RunMarket | null => {
  const market = poe1.market(deps.league, mode);
  if (!market.ok) {
    return null;
  }
  const { view, rates, priceExchange, warnings } = market.value;
  return {
    context: {
      rates,
      ninja: view,
      tierTable: null,
      poe1TierTable: poe1.tierTable(),
      poe1Request: poe1.request,
    },
    priceExchange,
    warnings,
  };
};

const marketOf = (deps: ColdStartDeps, mode: PricingInput['mode']): RunMarket | null =>
  deps.poe1 === undefined ? poe2MarketOf(deps) : poe1MarketOf(deps, deps.poe1, mode);

/** S4's ladder over the built input (the input's game is its policy), the trade calls through the module's background adapter. */
const price = async (deps: ColdStartDeps, input: PricingInput) => {
  const market = marketOf(deps, input.mode);
  if (market === null) {
    return null;
  }
  const pseudoTables = deps.pseudoTables();
  const ran = await deps.runPricing(
    input,
    {
      ...market.context,
      rng: deps.runId,
      ...(pseudoTables === null ? {} : { pseudoTables }),
      ownAccounts: deps.ownAccounts(),
      nowMs: deps.nowMs(),
      storeWritable: deps.storeWritable(),
      ...liquidityOf(deps, input.item.category),
      // S13 R30: a background run skips the oracle.
      priority: 'background',
      ...(deps.maxSearches === undefined ? {} : { maxSearches: deps.maxSearches }),
    },
    {
      ...deps.trade,
      priceExchange: market.priceExchange,
      onPage: () => undefined,
      onStep: () => undefined,
    },
  );
  return withWarningsAfter(ran, market.warnings);
};

/** D-S12bP-7: a runPricing Err writes no row and defers with its kind. */
const missOf = (kind: string, error: string): PassResult =>
  missed(
    kind === 'budget' || kind === 'rate-limited' ? 'bank-refused' : 'pricing',
    `${kind}: ${error}`,
  );

/** What a refused build answers: S28 R4a's unreadable item text is an archive miss with no row, any other a refused row. */
const unbuilt = async (
  listing: OwnListing,
  deps: ColdStartDeps,
  o: {
    readonly itemText: string;
    readonly refusal: ListingRefusal;
  },
): Promise<PassResult> =>
  o.refusal.reason === 'bad-request'
    ? missed('archive', o.refusal.error)
    : writeRefused(listing, deps, {
        itemText: o.itemText,
        reason: o.refusal.cause ?? o.refusal.reason,
        error: o.refusal.error,
      });

type BuiltInput = Extract<Rung0Outcome, { kind: 'input' }>;

/** The input a cold start prices, or the reason its refused row stores. */
const pricedInputOf = (built: Rung0Outcome): Result<BuiltInput, Refused> => {
  if (built.kind === 'unique-candidates') {
    // Q-S12bP-3: a cold start never asks the user which unique.
    return {
      ok: false,
      error: { reason: 'unique-candidates', error: 'the unique is not named' },
    };
  }
  const refused = unjudgedOf(built.input);
  return refused === null ? { ok: true, value: built } : { ok: false, error: refused };
};

const coldOnce = async (listing: OwnListing, deps: ColdStartDeps): Promise<PassResult> => {
  const build = deps.ports.buildListingInput;
  if (build === null) {
    // D-S12b-X1: no row, no refused row, no 48 h hold and no deferral while game data has no input builder.
    return missed('no-input', 'game data holds no buildListingInput (S12b Task 14)');
  }
  const read = await readListing(listing, deps);
  if (!read.ok) {
    return read.error;
  }
  const { itemText } = read.value;
  const built = build({
    listing: read.value.listing,
    league: deps.league,
    trade: deps.tradeOptions,
    passSettled: (deps.passMisses ?? 0) >= MAX_PASS_MISSES,
  });
  if (!built.ok) {
    return unbuilt(listing, deps, { itemText, refusal: built.error });
  }
  const gap = passGapOf(deps.ninja, deps.league, built.value);
  if (gap !== null) {
    return missed('pass-incomplete', gap);
  }
  const input = pricedInputOf(built.value);
  return input.ok
    ? priceAndWrite(listing, deps, { itemText, built: input.value })
    : writeRefused(listing, deps, { itemText, ...input.error });
};

const priceAndWrite = async (
  listing: OwnListing,
  deps: ColdStartDeps,
  c: { readonly itemText: string; readonly built: BuiltInput },
): Promise<PassResult> => {
  const { itemText } = c;
  const { input, rung0Hash } = c.built;
  const ran = await price(deps, input);
  if (ran === null) {
    return missed('pricing', 'no-rates');
  }
  if (!ran.ok) {
    return missOf(ran.error.kind, ran.error.error);
  }
  return writeRun(listing, deps, {
    run: ran.value,
    itemText,
    rung0Hash,
    category: input.item.category,
  });
};

/** R6: every throw inside the pass is a miss of this listing. */
export const coldStart = async (listing: OwnListing, deps: ColdStartDeps): Promise<PassResult> => {
  try {
    return await coldOnce(listing, deps);
  } catch (error) {
    return missed('thrown', messageOf(error));
  }
};
