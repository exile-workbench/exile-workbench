// R31-R34, R36, R38: the finish (`src/Ladder/Suggest/SuggestLadder.Tail.cs:113-252`,
// `src/Workers/AgentPricer.cs:618-687`). The strict anchor over the final page, the thin rule, the floor rule and
// the wire rule (price iff ok, a withheld band as `info`), and the identity the run is a check of.
import type {
  Band,
  Floor,
  InfoAsk,
  InfoBand,
  ModVectorEntry,
  PriceBasis,
  PriceStatus,
  QueryId,
  StrictAnchor,
  Trade2Listing,
} from '@exile-workbench/contracts';
import { ChaosSchema, REASON_JOIN } from '@exile-workbench/contracts';
import { anchorApplies, anchorBelowQuorum, applyAnchor } from '../band/anchor.ts';
import { isMine } from '../band/own-listings.ts';
import { summarise, type Summary, type SummaryContext } from '../band/summarise.ts';
import { chaosValueOf } from '../ninja/chaos-value.ts';
import { modVectorOf, type HeldRung } from './anchor-take.ts';
import type { RunState } from './state.ts';
import type { Finished } from './tail.ts';

/** The floor's cheapest asks (`SuggestLadder.Tail.cs:164-167`). */
const FLOOR_ASKS = 5;

/** What the run is a check of (R41): the anchor snapshot on a floor, the final rung otherwise. */
type RunIdentity = {
  readonly queryBody: string | null;
  readonly modVector: readonly ModVectorEntry[];
  readonly droppedMods: readonly string[];
  readonly loweredMins: boolean;
  readonly totalMatching: number;
};

/** The numbers `assembleRun` copies. `summary` is the headline page's: the anchor page's strangers on a floor. */
export type Finish = RunIdentity & {
  readonly status: PriceStatus;
  /** Chaos, `band.low` iff `ok` (R34). */
  readonly price: number | null;
  readonly basis: PriceBasis | null;
  readonly band: Band | null;
  readonly info: InfoBand | null;
  readonly floor: Floor | null;
  readonly strictAnchor: StrictAnchor | null;
  readonly summary: Summary | null;
  readonly droppedMine: number;
  readonly queryId: QueryId | null;
  readonly warnings: readonly string[];
};

type PricedAsk = { readonly listing: Trade2Listing; readonly chaos: number; readonly ask: InfoAsk };

const priced = (page: readonly Trade2Listing[], ctx: SummaryContext): PricedAsk[] =>
  page.flatMap((listing) => {
    const price = listing.listing.price;
    const chaos =
      price === undefined ? null : chaosValueOf(price.amount, price.currency, ctx.rates);
    return price === undefined || chaos === null
      ? []
      : [
          {
            listing,
            chaos,
            ask: {
              chaos: ChaosSchema.parse(chaos),
              amount: price.amount,
              currency: price.currency,
            },
          },
        ];
  });

const sortedChaos = (asks: readonly PricedAsk[]): number[] =>
  asks.map((ask) => ask.chaos).sort((a, b) => a - b);

const chaosBand = (band: { readonly low: number; readonly high: number }): Band => ({
  low: ChaosSchema.parse(band.low),
  high: ChaosSchema.parse(band.high),
});

/** R32's reason, pluralised as the old door wrote it (`AgentPricer.cs:626-628`). */
const thinReason = (n: number): string =>
  `too few identical items: other players list ${String(n)} with every modifier of yours`;

/** R38: no market is a run with nothing priced and its warnings. */
const noMarket = (finished: Extract<Finished, { kind: 'no-market' }>, state: RunState): Finish => ({
  status: 'no-market',
  price: null,
  basis: null,
  band: null,
  info: null,
  floor: null,
  strictAnchor: null,
  summary: null,
  droppedMine: 0,
  queryId: null,
  warnings: finished.warnings,
  queryBody: finished.rung?.request.text ?? null,
  modVector: modVectorOf(state.active),
  droppedMods: [...state.droppedMods],
  loweredMins: state.loweredMins,
  totalMatching: 0,
});

/** R31: the anchor applies only when the run relaxed past it, compared by request text. */
const strictAnchorOf = (
  state: RunState,
  over: {
    readonly finalText: string;
    readonly anchorPage: readonly PricedAsk[] | null;
    readonly relaxed: Summary;
    readonly ownAccounts: readonly string[];
  },
): StrictAnchor | null => {
  const { finalText, anchorPage, relaxed, ownAccounts } = over;
  const taken = state.anchor;
  if (taken === null || anchorPage === null || taken.text === finalText) {
    return null;
  }
  const asks = sortedChaos(anchorPage.filter((ask) => !isMine(ask.listing, ownAccounts)));
  const ownAsks = sortedChaos(anchorPage.filter((ask) => isMine(ask.listing, ownAccounts)));
  return {
    rung: taken.rung,
    total: taken.total,
    asks: asks.map((chaos) => ChaosSchema.parse(chaos)),
    ownAsks: ownAsks.map((chaos) => ChaosSchema.parse(chaos)),
    applied: anchorApplies(asks, relaxed),
    relaxedLow: relaxed.band === null ? null : ChaosSchema.parse(relaxed.band.low),
    separatedBy: state.droppedMods.slice(taken.droppedCount),
  };
};

/** R33: the final page as the floor; its numbers never become the headline. */
const floorOf = (state: RunState, summary: Summary): Floor | null => {
  if (!state.floorMode || state.anchor === null || summary.band === null) {
    return null;
  }
  const asks = summary.kept
    .toSorted((a, b) => a.chaos - b.chaos)
    .slice(0, FLOOR_ASKS)
    .map((ask) => ({
      chaos: ChaosSchema.parse(ask.chaos),
      amount: ask.amount,
      currency: ask.currency,
      indexed: ask.listing.listing.indexed ?? '',
    }));
  return {
    ...chaosBand(summary.band),
    droppedIdentity: [...state.droppedIdentity],
    ...(state.floorPresenceOnly ? { presenceOnly: true } : {}),
    ...(state.floorSubsets.length > 0 ? { subsets: [...state.floorSubsets] } : {}),
    asks,
  };
};

/** R41: the anchor snapshot on a floor (`SuggestLadder.Tail.cs:177-180`), the final rung otherwise. */
const identityOf = (
  state: RunState,
  rung: HeldRung,
  floorAnchor: RunState['anchor'],
): RunIdentity =>
  floorAnchor === null
    ? {
        queryBody: rung.request.text,
        modVector: modVectorOf(state.active),
        droppedMods: [...state.droppedMods],
        loweredMins: state.loweredMins,
        totalMatching: rung.total,
      }
    : {
        queryBody: floorAnchor.text,
        modVector: floorAnchor.modVector,
        droppedMods: state.droppedMods.slice(0, floorAnchor.droppedCount),
        loweredMins: floorAnchor.loweredMins,
        totalMatching: floorAnchor.total,
      };

type Headline = Pick<Finish, 'status' | 'price' | 'basis' | 'band' | 'info'>;

/**
 * R32, R34 (`AgentPricer.cs:618-687`), D-173: a thin applied anchor sets no price and builds no range from its
 * identical asks: `info` names them beside the similar items' market (R31's relaxed band), with its reason.
 * `price` is `band.low` iff the status is `ok`.
 */
const headlineOf = (over: {
  /** The band before the wire rule: anchored, or the floor's headline page's. */
  readonly held: { readonly low: number; readonly high: number } | null;
  readonly summary: Summary;
  /** The relaxed (final) page's band the anchor was compared against. */
  readonly relaxed: { readonly low: number; readonly high: number } | null;
  /** The applied anchor's stranger asks, cheapest first, null when no anchor applied. */
  readonly identical: readonly InfoAsk[] | null;
}): Headline => {
  const { held, summary, relaxed, identical } = over;
  const thin = identical !== null && anchorBelowQuorum(identical.length) ? identical : null;
  // R29 (ADR-0011): a stale page withholds nothing, its old market line rides in the page's warnings.
  const reasons = thin === null ? [] : [thinReason(thin.length)];
  const status = thin === null ? summary.status : 'insufficient_data';
  const band = reasons.length > 0 || held === null ? null : chaosBand(held);
  if (band === null) {
    const info =
      thin !== null && relaxed !== null
        ? { ...chaosBand(relaxed), reason: reasons.join(REASON_JOIN), asks: thin }
        : null;
    return { status, price: null, basis: null, band: null, info };
  }
  return {
    status,
    price: status === 'ok' ? band.low : null,
    basis: identical === null ? 'band' : 'anchor',
    band,
    info: null,
  };
};

export const finish = (
  finished: Exclude<Finished, { kind: 'fetch-failed' }>,
  state: RunState,
  ctx: SummaryContext,
): Finish => {
  if (finished.kind === 'no-market') {
    return noMarket(finished, state);
  }
  const { rung, page } = finished;
  const summary = summarise(page, ctx);
  const taken = state.anchor;
  const anchorListings =
    taken === null || taken.failed ? undefined : state.pages.get(taken.queryId);
  const anchorPage = anchorListings === undefined ? null : priced(anchorListings, ctx);
  const strictAnchor = strictAnchorOf(state, {
    finalText: rung.request.text,
    anchorPage,
    relaxed: summary,
    ownAccounts: ctx.ownAccounts,
  });
  const applied = strictAnchor?.applied === true;
  const floor = floorOf(state, summary);
  // On a floor (taken anchor implied) every headline number is the anchor page's strangers.
  const floorAnchor = floor === null ? null : taken;
  const strangers = (anchorPage ?? []).filter((ask) => !isMine(ask.listing, ctx.ownAccounts));
  const own =
    floorAnchor === null
      ? summary
      : summarise(
          strangers.map((ask) => ask.listing),
          ctx,
        );
  const anchored =
    applied && summary.band !== null ? applyAnchor(summary.band, strictAnchor.asks) : summary.band;
  const headline = headlineOf({
    held: floor === null ? anchored : own.band,
    summary: own,
    relaxed: summary.band,
    identical: applied
      ? strangers.toSorted((a, b) => a.chaos - b.chaos).map((stranger) => stranger.ask)
      : null,
  });
  return {
    ...identityOf(state, rung, floorAnchor),
    ...headline,
    floor,
    strictAnchor,
    summary: own,
    droppedMine:
      floorAnchor === null ? summary.droppedMine : (anchorPage ?? []).length - strangers.length,
    queryId: rung.queryId,
    warnings: [],
  };
};
