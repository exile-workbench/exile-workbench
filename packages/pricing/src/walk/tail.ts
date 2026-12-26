// R24, R37, R38: the tail (`src/Ladder/Suggest/SuggestLadder.Tail.cs:25-111`). No held search or a held total of 0
// is no market. Otherwise the held rung's first `FETCH_LIMIT` ids are the final page, from a page the run already
// holds (0 fetches) or one fetch, checked for asks the site's currency order hides (R48). A page with no convertible
// stranger ask is no market with the sentence naming why.
import type { Trade2Listing } from '@exile-workbench/contracts';
import { isMine, ownListings } from '../band/own-listings.ts';
import type { SummaryContext } from '../band/summarise.ts';
import { FETCH_LIMIT } from '../constants.ts';
import { chaosValueOf } from '../ninja/chaos-value.ts';
import type { Answer, Command } from '../types.ts';
import { completePage, type HeldRung } from './anchor-take.ts';
import { fetchStep } from './commands.ts';
import { sweepRung, type SweepContext } from './currency-sweep.ts';
import type { RunState } from './state.ts';

/** R38's line when no other line applies. */
export const NO_MARKET_WARNING = 'No market: nothing comparable is listed right now.';

/** The summary context and the rung the walk ends on: null when no search answered with a query id. */
type TailContext = SummaryContext &
  Pick<SweepContext, 'fallbackPending'> & {
    readonly held: HeldRung | null;
    /** The exact path's smaller page (R39), `FETCH_LIMIT` when absent. */
    readonly pageSize?: number;
    /** Told each page with a priced stranger: the fetched one before its sweep, then the final one. */
    readonly onPriced?: (page: readonly Trade2Listing[]) => void;
  };

/**
 * `no-market`: a `PriceRun`, never a refusal (R38), with its warnings. `priced`: the final page of `rung`.
 * `fetch-failed`: the final fetch failed, the walk reads `answer` by R40 (`classify(answer, 'fetch', gateMs)`).
 */
export type Finished =
  | {
      readonly kind: 'no-market';
      readonly rung: HeldRung | null;
      readonly warnings: readonly string[];
    }
  | { readonly kind: 'priced'; readonly rung: HeldRung; readonly page: readonly Trade2Listing[] }
  | { readonly kind: 'fetch-failed'; readonly rung: HeldRung; readonly answer: Answer };

/** First-seen order, each once (`SuggestLadder.Tail.cs:100-103`, `Distinct(StringComparer.Ordinal)`). */
const distinct = (values: readonly string[]): string[] => [...new Set(values)];

/** R37: why a page with no convertible stranger ask prices nothing; both counts are pre-exclusion. */
const emptiedWarnings = (
  page: readonly Trade2Listing[],
  ctx: SummaryContext,
): readonly string[] => {
  const mine = page.filter((listing) => isMine(listing, ctx.ownAccounts)).length;
  const own = ownListings(page.length, mine);
  if (own.emptied) {
    return own.sentences;
  }
  const unconvertible = distinct(
    page.flatMap((listing) => {
      const price = listing.listing.price;
      if (price === undefined) {
        return [];
      }
      return chaosValueOf(price.amount, price.currency, ctx.rates) === null ? [price.currency] : [];
    }),
  );
  const named = unconvertible.length > 0 ? unconvertible.join(', ') : 'no currency';
  return [
    `${String(page.length)} similar items for sale, none at a price we can convert: they ask for ${named}`,
  ];
};

/** A stranger ask some rate converts: the page can be priced. */
const hasPricedStranger = (page: readonly Trade2Listing[], ctx: SummaryContext): boolean =>
  page.some((listing) => {
    const price = listing.listing.price;
    return (
      !isMine(listing, ctx.ownAccounts) &&
      price !== undefined &&
      chaosValueOf(price.amount, price.currency, ctx.rates) !== null
    );
  });

export function* tail(state: RunState, ctx: TailContext): Generator<Command, Finished, Answer> {
  const rung = ctx.held;
  if (rung === null || rung.total === 0) {
    return { kind: 'no-market', rung, warnings: [NO_MARKET_WARNING] };
  }
  const size = ctx.pageSize ?? FETCH_LIMIT;
  const ids = rung.ids.slice(0, size);
  // The quorum or anchor check may hold this rung's page already (`SuggestLadder.Tail.cs:33-34`).
  let page: readonly Trade2Listing[] | undefined = state.pages.get(rung.queryId);
  if (page === undefined || page.length === 0) {
    const answer = yield* fetchStep(state, rung.queryId, ids);
    const fetched = completePage(answer);
    if (fetched === null) {
      return { kind: 'fetch-failed', rung, answer };
    }
    page = fetched;
  }
  if (hasPricedStranger(page, ctx)) {
    ctx.onPriced?.(page);
  }
  // The swept page is the rung's from here on: the fallback's anchor reads it too (R31, R39).
  const final = yield* sweepRung(state, { rung, page, size }, ctx);
  state.pages.set(rung.queryId, [...final]);
  if (!hasPricedStranger(final, ctx)) {
    return { kind: 'no-market', rung, warnings: emptiedWarnings(final, ctx) };
  }
  ctx.onPriced?.(final);
  return { kind: 'priced', rung, page: final };
}
