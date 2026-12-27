// The replay's run assembly: the source's identity carried unchanged, the band, mode and status from
// `summarise` over the one fetched page, no anchor, floor or relaxation step. The members a summary fills are
// built as `assembleRun` builds them (`packages/pricing/src/run/assemble.ts`, `pageOf`, `listingRow`).
import {
  ChaosSchema,
  DivineSchema,
  PRICE_RUN_VERSION,
  PriceRunSchema,
  type PriceListing,
  type PriceRun,
  type Result,
  type Trade2Listing,
} from '@exile-workbench/contracts';
import { headlineAsk, type HeadlineRule } from '../band/headline.ts';
import { isMine, ownListings } from '../band/own-listings.ts';
import { summarise, type Summary } from '../band/summarise.ts';
import { policyOf } from '../policy/index.ts';
import { ratesOf } from '../run/assemble.ts';
import { hiddenAsksWarning, lowerRollsWarning } from '../run/warnings.ts';
import type { RunContext } from '../types.ts';
import type { ReplayPage } from './replay-send.ts';

export type ReplayContext = {
  readonly nowMs: number;
  readonly rates: RunContext['rates'];
  readonly ownAccounts: readonly string[];
  /** 32 lower-case hex characters, drawn by the caller. */
  readonly runId: string;
};

export type ReplayPageIn = {
  readonly searchTotal: number | null;
  readonly queryId: PriceRun['queryId'];
  readonly listings: readonly Trade2Listing[];
  readonly fetches: number;
} & Pick<ReplayPage, 'sweeps' | 'unchecked'>;

export type InvalidRun = { readonly kind: 'invalid-run'; readonly detail: string };

const NO_STRANGER = 'no stranger listing on the replay page';
const TOO_FEW = 'too few comparables on the replay page';

/** `assemble.ts` onlineOf: a fee present, or a truthy `account.online`. */
const onlineOf = (listing: Trade2Listing): boolean =>
  listing.listing.fee !== undefined || Boolean(listing.listing.account?.online);

/** `assemble.ts` listingRow. */
const listingRow = (ask: Summary['kept'][number]): PriceListing => ({
  id: ask.listing.id,
  chaos: ChaosSchema.parse(ask.chaos),
  amount: ask.amount,
  currency: ask.currency,
  indexed: ask.listing.listing.indexed ?? null,
  online: onlineOf(ask.listing),
});

/** `assemble.ts` pageOf: the page's numbers, zero and null with no stranger. */
const pageOf = (summary: Summary | null) => ({
  marketAsks:
    summary === null || summary.marketAsks === null ? null : ChaosSchema.parse(summary.marketAsks),
  mode:
    summary === null || summary.mode === null
      ? null
      : { ...summary.mode, chaos: ChaosSchema.parse(summary.mode.chaos) },
  medianChaos:
    summary === null || summary.kept.length === 0 ? null : ChaosSchema.parse(summary.median),
  medianAgeDays: summary?.medianAgeDays ?? null,
  priceFixing: summary?.priceFixing ?? false,
  outliersRemoved: summary?.outliersRemoved ?? 0,
  comparables: summary?.comparables ?? 0,
  freshCount: summary?.freshCount ?? 0,
  stale: summary?.stale ?? false,
  listings: (summary?.kept ?? []).map(listingRow),
  outliers: (summary?.rejected ?? []).map(listingRow),
});

const warningsOf = (
  summary: Summary | null,
  page: ReplayPageIn,
  ownAccounts: readonly string[],
): string[] => {
  if (summary === null) {
    const mine = page.listings.filter((l) => isMine(l, ownAccounts)).length;
    const own = ownListings(page.listings.length, mine);
    return own.emptied ? [...own.sentences] : [NO_STRANGER];
  }
  const warnings = [
    ...(page.unchecked.length > 0 ? [hiddenAsksWarning(page.unchecked)] : []),
    ...summary.warnings,
  ];
  return summary.status === 'insufficient_data' && warnings.length === 0 ? [TOO_FEW] : warnings;
};

/** The replay asks the source's lowered mins again, so its price stands on them too. */
const lowerWarningOf = ({ lowerRolls }: PriceRun): string[] =>
  lowerRolls === undefined ? [] : [lowerRollsWarning(lowerRolls)];

const invalid = (detail: string): Result<never, InvalidRun> => ({
  ok: false,
  error: { kind: 'invalid-run', detail },
});

/** The headline of a summary: the band basis, the price by the game's rule. */
const headlineOf = (
  summary: Summary | null,
  { divineRate, rule }: { readonly divineRate: number; readonly rule: HeadlineRule },
) => {
  const ask = summary === null ? null : headlineAsk(summary, rule);
  if (summary?.status !== 'ok' || summary.band === null || ask === null) {
    return { price: null, divine: null, basis: null, band: null };
  }
  const amount = ChaosSchema.parse(ask);
  return {
    price: { amount, currency: 'chaos' as const },
    divine: DivineSchema.parse(amount / divineRate),
    basis: 'band' as const,
    band: { low: ChaosSchema.parse(summary.band.low), high: ChaosSchema.parse(summary.band.high) },
  };
};

/** The identity the replay carries from its source, unchanged. */
const carriedOf = (source: PriceRun) => ({
  queryBody: source.queryBody,
  modVector: source.modVector,
  droppedMods: source.droppedMods,
  loweredMins: source.loweredMins,
  soften: source.soften,
  relaxedIdentity: source.relaxedIdentity,
  unimposedMods: source.unimposedMods,
  populationSwap: source.populationSwap,
  ...(source.lowerRolls === undefined ? {} : { lowerRolls: source.lowerRolls }),
});

/** The replay of the stored body, its tape row. */
const replayStep = (source: PriceRun, page: ReplayPageIn): PriceRun['steps'][number] => ({
  index: 1,
  kind: 'search',
  mods: source.modVector.length,
  total: page.searchTotal,
  dropped: null,
  softened: null,
  factor: null,
  verdict: 'replay',
});

/** The replay's tape: the stored body's row, then one per currency sweep. */
const tapeOf = (source: PriceRun, page: ReplayPageIn): PriceRun['steps'] => [
  replayStep(source, page),
  ...page.sweeps.map((row, at) => ({ ...row, index: at + 2, mods: source.modVector.length })),
];

export const assembleReplay = (
  source: PriceRun,
  page: ReplayPageIn,
  ctx: ReplayContext,
): Result<PriceRun, InvalidRun> => {
  const policy = policyOf(source.game);
  const held = ratesOf(ctx.rates, policy.requiredRates);
  if (held === null) {
    return invalid('rates: no divine and exalted rate');
  }
  const { rates, table } = held;
  const strangers = page.listings.filter((l) => !isMine(l, ctx.ownAccounts));
  const summary =
    strangers.length === 0
      ? null
      : summarise(page.listings, {
          nowMs: ctx.nowMs,
          rates: table,
          ownAccounts: ctx.ownAccounts,
        });
  const status = summary?.status ?? 'no-market';
  const total = page.searchTotal ?? page.listings.length;
  const run: PriceRun = {
    v: PRICE_RUN_VERSION,
    runId: ctx.runId,
    game: source.game,
    league: source.league,
    form: 'itemText',
    status,
    ...headlineOf(summary, { divineRate: rates.divine, rule: policy.headline }),
    info: null,
    floor: null,
    ...pageOf(summary),
    totalMatching: total,
    droppedMine: summary?.droppedMine ?? page.listings.length - strangers.length,
    identified: source.identified,
    rates,
    ratesFrom: table.from,
    strictAnchor: null,
    countOracle: null,
    ...carriedOf(source),
    steps: tapeOf(source, page),
    rungs: [],
    dropOrderPreview: source.dropOrderPreview,
    spend: { searches: 1 + page.sweeps.length, fetches: page.fetches },
    queryId: status === 'no-market' ? null : page.queryId,
    rung: status === 'no-market' || page.queryId === null ? null : 1,
    warnings: [
      ...(summary === null ? [] : lowerWarningOf(source)),
      ...warningsOf(summary, page, ctx.ownAccounts),
    ],
    ...(source.unidentified === true ? { unidentified: true as const } : {}),
  };
  // Never a run the schema refuses.
  const checked = PriceRunSchema.safeParse(run);
  if (!checked.success) {
    const first = checked.error.issues[0];
    return invalid(`${first?.path.join('.') ?? ''}: ${first?.message ?? 'invalid'}`);
  }
  return { ok: true, value: checked.data };
};
