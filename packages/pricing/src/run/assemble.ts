// The PriceRun table of the spec, member by member (S1 R12): `finish`'s numbers copied, never recomputed
// (R34), the identified state (R7), the replay identity and the tape (R41), the warnings (`warnings.ts`).
// Old sources: `src/Ladder/Suggest/SuggestLadder.Tail.cs:212-251`, `src/Workers/AgentPricer.cs:607-687`.
import {
  ChaosSchema,
  CurrencyIdSchema,
  DivineSchema,
  PRICE_RUN_VERSION,
  type DropOrderEntry,
  type LowerRoll,
  type PopulationSwap,
  type PriceListing,
  type PriceRun,
  type PriceRung,
  type Rates,
  type Trade2Listing,
} from '@exile-workbench/contracts';
import { isCoarseRoll } from '@exile-workbench/contracts/coarse-roll';
import type { Summary } from '../band/summarise.ts';
import { dropOrder } from '../rank/drop-order.ts';
import type { PricingInput, RunContext } from '../types.ts';
import type { HeldRung } from '../walk/anchor-take.ts';
import type { Finish } from '../walk/finish.ts';
import type { RunState } from '../walk/state.ts';
import { isPopulationSwap } from '../walk/swap-guard.ts';
import { runWarnings } from './warnings.ts';

// S13 R23 (plan decision P4): the liquidity members are optional here, the walk passes them.
type AssembleContext = Pick<RunContext, 'rates' | 'liquidity' | 'liquidityError'> & {
  /** The rung the walk ended on: `rung` is its tape position, null on no-market (R38). */
  readonly held: HeldRung | null;
};

type AssembleParts = {
  readonly state: RunState;
  readonly input: Pick<PricingInput, 'league' | 'filters' | 'stats'>;
  readonly ctx: AssembleContext;
  /** 32 lower-case hex characters, drawn once from `ctx.rng` by the driver (R47). */
  readonly runId: string;
};

/**
 * The run's one S8 table as the rates S1 holds, null without the policy's required ones (R2), as S12b's replay reads it too.
 * A PoE1 run needs no exalted rate (S23 R19): without a positive one it records none.
 */
export const ratesOf = (
  rates: RunContext['rates'],
  required: RunState['policy']['requiredRates'],
): { readonly rates: Rates; readonly table: NonNullable<RunContext['rates']> } | null => {
  const divine = rates?.rateOf(CurrencyIdSchema.parse('divine')) ?? null;
  const asked = rates?.rateOf(CurrencyIdSchema.parse('exalted')) ?? null;
  const exalted = asked !== null && asked > 0 ? asked : null;
  if (rates === null || divine === null || (exalted === null && required.includes('exalted'))) {
    return null;
  }
  return {
    rates: {
      divine: ChaosSchema.parse(divine),
      ...(exalted === null ? {} : { exalted: ChaosSchema.parse(exalted) }),
    },
    table: rates,
  };
};

const preflightedRates = (
  ...asked: Parameters<typeof ratesOf>
): NonNullable<ReturnType<typeof ratesOf>> => {
  const held = ratesOf(...asked);
  if (held === null) {
    throw new Error('assembleRun: the run has no divine and exalted rate; preflight refuses it');
  }
  return held;
};

/** `ListingArchiveRow.cs:78-90`: a fee present, or a truthy `account.online`. */
const onlineOf = (listing: Trade2Listing): boolean =>
  listing.listing.fee !== undefined || Boolean(listing.listing.account?.online);

const listingRow = (ask: Summary['kept'][number]): PriceListing => ({
  id: ask.listing.id,
  chaos: ChaosSchema.parse(ask.chaos),
  amount: ask.amount,
  currency: ask.currency,
  indexed: ask.listing.listing.indexed ?? null,
  online: onlineOf(ask.listing),
});

/** `DropOrder.StructuralDrop` (`src/Ladder/DropOrder.cs`): the rung of the largest swap ratio, first on a tie. */
const populationSwapOf = (rungs: readonly PriceRung[]): PopulationSwap | null => {
  let worst: PopulationSwap | null = null;
  for (const rung of rungs) {
    const swapped = isPopulationSwap(rung.totalBefore, rung.totalAfter);
    const ratio = rung.totalAfter / rung.totalBefore;
    if (swapped && (worst === null || ratio > worst.ratio)) {
      worst = { droppedText: rung.droppedText, ratio };
    }
  }
  return worst;
};

/** `SuggestLadder.cs:92`: the enabled stats in drop order, each with the run's one key and its source (S13 R22). */
const dropOrderPreviewOf = (
  stats: PricingInput['stats'],
  keyOf: RunState['keyOf'],
): DropOrderEntry[] =>
  dropOrder(
    stats.filter((stat) => !stat.disabled),
    keyOf,
  ).map((stat) => ({ text: stat.text, ...keyOf(stat) }));

/** The searched fractured lines (S6 R18). */
const fracturedTexts = (stats: PricingInput['stats']): string[] =>
  stats
    .filter((stat) => !stat.disabled && stat.tradeIds.some((id) => id.startsWith('fractured.')))
    .map((stat) => stat.text);

/** The lines the price was searched with: the exact copies' own when an applied anchor set it (R31). */
const pricedLines = (finished: Finish, { anchor }: RunState): Finish['modVector'] =>
  finished.basis === 'anchor' && anchor !== null ? anchor.modVector : finished.modVector;

/**
 * R13 (25.12.2026): the small whole rolls the run's answer was searched under, each with the min it asked for; a line the
 * search left out stands at any roll.
 */
const lowerRollsOf = (stats: PricingInput['stats'], searched: Finish['modVector']): LowerRoll[] =>
  stats.flatMap((stat) => {
    const roll = stat.roll?.min ?? null;
    if (stat.disabled || roll === null || !isCoarseRoll({ roll, dp: stat.roll?.dp === true })) {
      return [];
    }
    const min =
      searched.find(({ id, text }) => id === (stat.tradeIds[0] ?? null) && text === stat.text)
        ?.min ?? null;
    return min === null || min < roll ? [{ text: stat.text, min }] : [];
  });

/** The searched lines the warnings name. */
const warnedLines = (stats: PricingInput['stats'], searched: Finish['modVector']) => ({
  fractured: fracturedTexts(stats),
  lowerRolls: lowerRollsOf(stats, searched),
});

/** The headline price in chaos and in divine, null on a run that priced nothing. */
const headlineOf = (chaos: number | null, rates: Rates): Pick<PriceRun, 'price' | 'divine'> =>
  chaos === null
    ? { price: null, divine: null }
    : {
        price: { amount: ChaosSchema.parse(chaos), currency: 'chaos' },
        divine: DivineSchema.parse(chaos / rates.divine),
      };

/** The headline page's numbers, zero and null on no-market (R38). */
const pageOf = (summary: Summary | null) => ({
  marketAsks:
    summary === null || summary.marketAsks === null ? null : ChaosSchema.parse(summary.marketAsks),
  mode:
    summary === null || summary.mode === null
      ? null
      : { ...summary.mode, chaos: ChaosSchema.parse(summary.mode.chaos) },
  // Over the kept asks, as the old record wrote it on an insufficient page too; none when nothing was kept.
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

export const assembleRun = (finished: Finish, parts: AssembleParts): PriceRun => {
  const { state, input, ctx, runId } = parts;
  const { rates, table } = preflightedRates(ctx.rates, state.policy.requiredRates);
  const unidentified = input.filters.unidentified.value;
  const lines = warnedLines(input.stats, pricedLines(finished, state));
  return {
    v: PRICE_RUN_VERSION,
    runId,
    game: state.policy.game,
    league: input.league,
    form: 'itemText',
    status: finished.status,
    ...headlineOf(finished.price, rates),
    basis: finished.basis,
    band: finished.band,
    info: finished.info,
    floor: finished.floor,
    ...pageOf(finished.summary),
    totalMatching: finished.totalMatching,
    droppedMine: finished.droppedMine,
    identified: !unidentified,
    rates,
    ratesFrom: table.from,
    strictAnchor: finished.strictAnchor,
    countOracle: state.countOracle,
    queryBody: finished.queryBody,
    modVector: [...finished.modVector],
    droppedMods: [...finished.droppedMods],
    loweredMins: finished.loweredMins,
    soften: state.dial === null ? null : { ...state.dial },
    relaxedIdentity: [...state.relaxedIdentity],
    unimposedMods: [],
    populationSwap: populationSwapOf(state.rungs),
    steps: state.steps.map((step) => ({ ...step })),
    rungs: state.rungs.map((rung) => ({ ...rung })),
    dropOrderPreview: dropOrderPreviewOf(input.stats, state.keyOf),
    spend: { ...state.spend },
    queryId: finished.queryId,
    // The answering search's tape position (`AgentPricer.cs:654-661`), none without a query id (R38).
    rung: finished.queryId === null || ctx.held === null ? null : ctx.held.stepIndex + 1,
    warnings: runWarnings({
      unidentified,
      status: finished.status,
      finishWarnings: finished.warnings,
      info: finished.info,
      pageWarnings: finished.summary?.warnings ?? [],
      fetchFailures: state.fetchFailures,
      tierFallback: state.tierFallback,
      comparables: finished.summary?.comparables ?? 0,
      floorLabels: finished.floor?.droppedIdentity ?? null,
      unchecked: ctx.held === null ? [] : (state.sweep.unchecked.get(ctx.held.request.text) ?? []),
      ...lines,
      liquidityError: ctx.liquidity === null ? (ctx.liquidityError ?? 'unknown') : null,
    }),
    ...(unidentified ? { unidentified: true as const } : {}),
    ...(lines.lowerRolls.length === 0 ? {} : { lowerRolls: lines.lowerRolls }),
  };
};
