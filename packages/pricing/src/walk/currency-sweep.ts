// The currency sweep. The trade site sorts listings of different currencies by its own ratio, so a page that holds
// only the first matches can hide a cheaper ask of another currency. Each main currency whose cheapest hidden ask could
// cost clearly less than the page's price is asked for alone and its cheapest listings are merged into the page.
import { CurrencyIdSchema, type Trade2Listing } from '@exile-workbench/contracts';
import { excludePage } from '../band/exclusions.ts';
import { isMine } from '../band/own-listings.ts';
import { summarise, type SummaryContext } from '../band/summarise.ts';
import { MAX_ORDER_ERROR, MAX_SWEEP_SEARCHES, SWEEP_PRICE_SHARE } from '../constants.ts';
import { chaosValueOf } from '../ninja/chaos-value.ts';
import type { SweepCurrency } from '../policy/types.ts';
import { inCurrency, namesCurrency } from '../query/currency-option.ts';
import { classify } from '../run/classify.ts';
import type { Answer, Command } from '../types.ts';
import { completePage, type HeldRung } from './anchor-take.ts';
import { searchCap } from './budget.ts';
import { fetchPage, sendSearch, type CallState, type SearchRequest } from './commands.ts';
import type { RunState } from './state.ts';

/** What a sweep reads and writes of the run; a market-watch replay builds one of its own. */
export type SweepState = CallState &
  Pick<RunState, 'sweep'> &
  Partial<Pick<RunState, 'maxSearches' | 'heldSearches' | 'background'>>;

/** A fetched page and the search it came from. */
type SweepPage = {
  readonly request: SearchRequest;
  /** The search's total with the excluded ids out. */
  readonly total: number;
  /** How many ids of the search were asked for: fewer than `total` and the page may hide an ask. */
  readonly asked: number;
  readonly listings: readonly Trade2Listing[];
  /** The page size the merged page keeps. */
  readonly size: number;
  /** The tape's `mods`, null for a replay, which knows none. */
  readonly mods: number | null;
};

export type SweepContext = SummaryContext & {
  /** The policy's main currencies, empty: no sweep. */
  readonly currencies: readonly SweepCurrency[];
  /** A page that does not price ok is followed by another one, and one sweep is kept for that one. */
  readonly fallbackPending?: true;
};

const chaosOf = (
  { listing: { price } }: Trade2Listing,
  rates: SummaryContext['rates'],
): number | null =>
  price === undefined ? null : chaosValueOf(price.amount, price.currency, rates);

type Suspect = { readonly currency: SweepCurrency; readonly chaos: number };

/** The page's level, the band's low (PoE2's price can lie under it, and the band has to be right too), else the dearest kept ask, else every ask undercuts it. */
const priceOf = (listings: readonly Trade2Listing[], ctx: SummaryContext): number => {
  const { band, kept } = summarise(listings, ctx);
  if (band !== null) {
    return band.low;
  }
  return kept.length === 0 ? Infinity : Math.max(...kept.map((ask) => ask.chaos));
};

/**
 * The cheapest ask of `currency` the site can still hide: it lists one currency in rising amounts, so a hidden ask costs
 * at least the largest amount seen, and at least 1. Null when no rate prices it.
 */
const cheapestHidden = (
  currency: SweepCurrency,
  seen: readonly Trade2Listing[],
  ctx: SummaryContext,
): number | null => {
  const id = CurrencyIdSchema.parse(currency);
  const amounts = seen.flatMap(({ listing: { price } }) =>
    price?.currency === id ? [price.amount] : [],
  );
  const chaos = chaosValueOf(Math.max(1, ...amounts), id, ctx.rates);
  return chaos !== null && chaos > 0 ? chaos : null;
};

/**
 * The cheapest chaos a hidden ask is looked for at: the site puts every ask of the page before the hidden ones, so one
 * under this would need an order error past `MAX_ORDER_ERROR`. 0 for a page with no ask a rate prices.
 */
const leastHidden = (page: readonly Trade2Listing[], ctx: SummaryContext): number =>
  Math.max(0, ...page.map((listing) => chaosOf(listing, ctx.rates) ?? 0)) / MAX_ORDER_ERROR;

/** The pages of one sweep: what prices now, every listing the site answered, the currencies asked. */
type Swept = {
  readonly least: number;
  listings: readonly Trade2Listing[];
  seen: readonly Trade2Listing[];
  readonly asked: Set<SweepCurrency>;
};

/** The currencies that may hide an ask clearly under the page's price, the cheapest possible first. */
const suspectsOf = (swept: Swept, ctx: SweepContext): Suspect[] => {
  const limit = priceOf(swept.listings, ctx) * SWEEP_PRICE_SHARE;
  return ctx.currencies
    .filter((currency) => !swept.asked.has(currency))
    .flatMap((currency) => {
      const chaos = cheapestHidden(currency, swept.seen, ctx);
      return chaos !== null && chaos < limit && chaos >= swept.least ? [{ currency, chaos }] : [];
    })
    .sort((a, b) => a.chaos - b.chaos);
};

/**
 * Both pages, a listing once, cheapest by our chaos value first, unpriced asks last. Cut to the page size in strangers:
 * own asks stay beside them, counted as own, and never push a stranger out.
 */
const mergeFound = (
  page: readonly Trade2Listing[],
  found: readonly Trade2Listing[],
  over: { readonly size: number; readonly ctx: SummaryContext },
): readonly Trade2Listing[] => {
  const byId = new Map([...page, ...found].map((listing) => [listing.id, listing]));
  const valueOf = (listing: Trade2Listing): number =>
    chaosOf(listing, over.ctx.rates) ?? Number.MAX_VALUE;
  const sorted = [...byId.values()].sort((a, b) => valueOf(a) - valueOf(b));
  const mine = sorted.filter((listing) => isMine(listing, over.ctx.ownAccounts));
  const strangers = sorted.filter((listing) => !isMine(listing, over.ctx.ownAccounts));
  return [...strangers.slice(0, over.size), ...mine];
};

/** A failed call: its row says so, and a call the bank never sent is no spend. */
const failed = (state: SweepState, answer: Answer, family: Command['kind']): null => {
  const row = state.steps.at(-1);
  if (row !== undefined) {
    row.verdict = 'failed';
  }
  if (!answer.ok && classify(answer, family, () => 0).kind === 'wait') {
    if (family === 'search') {
      state.spend.searches -= 1;
      state.sweep.searches -= 1;
    } else {
      state.spend.fetches -= 1;
    }
  }
  return null;
};

/** The cheapest listings of the page's search priced in `currency`; null when a call failed. */
function* askCurrency(
  state: SweepState,
  page: SweepPage,
  currency: SweepCurrency,
): Generator<Command, readonly Trade2Listing[] | null, Answer> {
  state.sweep.searches += 1;
  const answer = yield* sendSearch(state, inCurrency(page.request.body, currency), {
    kind: 'currency-sweep',
    dropped: null,
    softened: null,
    factor: null,
    mods: page.mods,
    currency: CurrencyIdSchema.parse(currency),
    sweep: true,
  });
  if (!answer.ok || !('answer' in answer.value)) {
    return failed(state, answer, 'search');
  }
  const { id, result } = answer.value.answer;
  if (id === undefined || result.length === 0) {
    return [];
  }
  const ids = result.slice(0, page.size);
  const fetched = yield* fetchPage(state, { queryId: id, ids, sweep: true });
  return completePage(fetched) ?? failed(state, fetched, 'fetch');
}

/** The page with the cheapest asks of its suspicious currencies merged in, or the page as it was; once per search. */
export function* sweepCurrencies(
  state: SweepState,
  page: SweepPage,
  ctx: SweepContext,
): Generator<Command, readonly Trade2Listing[], Answer> {
  const { unchecked } = state.sweep;
  if (
    page.total <= page.asked ||
    ctx.rates === null ||
    namesCurrency(page.request.body) ||
    unchecked.has(page.request.text)
  ) {
    return page.listings;
  }
  unchecked.set(page.request.text, []);
  const swept: Swept = {
    least: leastHidden(page.listings, ctx),
    listings: page.listings,
    seen: page.listings,
    asked: new Set(),
  };
  let suspects = suspectsOf(swept, ctx);
  while (suspects[0] !== undefined) {
    const { currency } = suspects[0];
    const another = ctx.fallbackPending === true && summarise(swept.listings, ctx).status !== 'ok';
    const left = Math.min(
      MAX_SWEEP_SEARCHES - state.sweep.searches,
      searchCap(state) - state.spend.searches,
    );
    const fits = another ? left > 1 : left > 0;
    const found = fits ? yield* askCurrency(state, page, currency) : null;
    if (found === null) {
      unchecked.set(
        page.request.text,
        suspects.map((suspect) => suspect.currency),
      );
      break;
    }
    swept.asked.add(currency);
    if (found.length > 0) {
      swept.seen = [...swept.seen, ...found];
      swept.listings = mergeFound(swept.listings, found, { size: page.size, ctx });
      state.sweep.merged = swept.listings;
    }
    suspects = suspectsOf(swept, ctx);
  }
  return swept.listings;
}

/** The sweep over a ladder or exact rung's fetched page: the first `size` ids of its search. */
export function* sweepRung(
  state: RunState,
  held: {
    readonly rung: HeldRung;
    readonly page: readonly Trade2Listing[];
    readonly size: number;
  },
  ctx: Omit<SweepContext, 'currencies'>,
): Generator<Command, readonly Trade2Listing[], Answer> {
  const { rung, page, size } = held;
  return yield* sweepCurrencies(
    state,
    {
      request: rung.request,
      total: rung.total,
      asked: Math.min(rung.ids.length, size),
      listings: excludePage(page, state.excluded),
      size,
      mods: state.active.length,
    },
    { ...ctx, currencies: state.policy.sweepCurrencies },
  );
}

/** The page the last sweep merged into, once: null until another sweep merges. */
export const takeMerged = (state: SweepState['sweep']): readonly Trade2Listing[] | null => {
  const { merged } = state;
  state.merged = null;
  return merged;
};
