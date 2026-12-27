// The reprice verdict: the old pricer's rules (`old: ipc/reprice.ts:14`, `:38-44`, `:54`, `:101-167`) in
// their order, over the listing's newest run, the ask and the band compared in the ask's own currency.
import type { PriceRun } from '@exile-workbench/contracts';
import { lowerRollsText } from '@exile-workbench/contracts/coarse-roll';
import { ANCHOR_THIN_MAX_ASKS } from '../constants.ts';
import { policyOf } from '../policy/index.ts';

/** An ask under the run's price this long is unsold, never underpriced (`old: ipc/reprice.ts:54`). */
const UNSOLD_MIN_HOURS = 48;
const HOUR_MS = 3_600_000;

export type VerdictAction = 'silent' | 'thin' | 'overpriced' | 'underpriced' | 'unsold' | 'ok';

export type Verdict = {
  readonly action: VerdictAction;
  readonly reason: string;
  /** What to ask for, the run's price in the ask's currency: set only on overpriced and underpriced. */
  readonly target: { readonly amount: number; readonly currency: string } | null;
};

/** The run members the verdict reads. */
export type VerdictRun = Pick<
  PriceRun,
  | 'game'
  | 'status'
  | 'price'
  | 'band'
  | 'populationSwap'
  | 'droppedMods'
  | 'strictAnchor'
  | 'rates'
  | 'lowerRolls'
>;

type AskCurrency = 'chaos' | 'exalted' | 'divine';

const ASK_CURRENCIES: readonly string[] = ['chaos', 'exalted', 'divine'] as const;
const UNIT_MARK: Readonly<Record<AskCurrency, string>> = {
  chaos: 'c',
  exalted: 'ex',
  divine: 'div',
} as const;

const isAskCurrency = (c: string): c is AskCurrency => ASK_CURRENCIES.includes(c);

/** Chaos into the ask's currency through the run's rates (`show-price.ts`), null for a currency it cannot read. */
const inAskCurrency = (
  chaos: number,
  currency: string,
  rates: PriceRun['rates'],
): number | null => {
  if (!isAskCurrency(currency)) {
    return null;
  }
  const rate = { chaos: 1, exalted: rates.exalted, divine: rates.divine }[currency];
  return rate !== undefined && rate > 0 ? chaos / rate : null;
};

/** The run's price and band in the ask's currency, null when the run has none or the currency cannot be read. */
export const pricedBandIn = (
  { price, band, rates }: Pick<PriceRun, 'price' | 'band' | 'rates'>,
  currency: string,
): PricedBand | null => {
  if (price === null || band === null) {
    return null;
  }
  const [at, low, high] = [price.amount, band.low, band.high].map((chaos) =>
    inAskCurrency(chaos, currency, rates),
  );
  return typeof at !== 'number' || typeof low !== 'number' || typeof high !== 'number'
    ? null
    : { price: at, low, high };
};

/** `5d 20h` from whole hours (`old: ipc/reprice.ts`, daysAndHours). */
const daysAndHours = (hours: number): string => {
  const whole = Math.floor(hours);
  const d = Math.floor(whole / 24);
  return d === 0 ? `${String(whole)}h` : `${String(d)}d ${String(whole % 24)}h`;
};

type PricedBand = { readonly price: number; readonly low: number; readonly high: number };

/** The old verdict's input, every amount in one unit (the ask's currency). */
export type VerdictInput = {
  readonly ask: number | null;
  readonly unit: AskCurrency;
  /** The run's band with its headline, which no band is without: at or under the low in PoE2, the low itself in PoE1. */
  readonly band: PricedBand | null;
  /** The trash bound in the ask's currency; null: this game marks no trash. */
  readonly trashMax: number | null;
  readonly status: PriceRun['status'];
  readonly populationSwap: PriceRun['populationSwap'];
  readonly droppedMods: readonly string[] | null;
  /** The anchor's stranger asks in chaos: they are only named in the reason. */
  readonly strictAnchor: { readonly applied: boolean; readonly asks: readonly number[] } | null;
  readonly unsoldHours: number | null;
  /** The small whole rolls the band was searched under, absent when none. */
  readonly lowerRolls?: PriceRun['lowerRolls'];
};

const silent = (reason: string): Verdict => ({ action: 'silent', reason, target: null });

const swapSilence = (input: VerdictInput): Verdict | null => {
  const swap = input.populationSwap;
  // Only a swap the band was priced through silences: a row without droppedMods cannot say.
  if (
    swap !== null &&
    (input.droppedMods === null || input.droppedMods.includes(swap.droppedText))
  ) {
    return silent(
      `the estimate ignored "${swap.droppedText}", which grew the market ×${String(Math.round(swap.ratio))} — it prices a plainer item`,
    );
  }
  return null;
};

/** A band of +1 levels is no judge of a +2 ask: it would call every fair one overpriced. */
const lowerRollsSilence = ({ lowerRolls }: VerdictInput): Verdict | null =>
  lowerRolls === undefined
    ? null
    : silent(
        `the estimate counted lower rolls too: ${lowerRollsText(lowerRolls)} — items with your roll can cost far more`,
      );

/** The old rules in their order (`old: ipc/reprice.ts:101-167`), the lower rolls' silence once there is a band. */
export const verdictOf = (input: VerdictInput): Verdict => {
  const swapped = swapSilence(input);
  if (swapped !== null) {
    return swapped;
  }
  const anchor = input.strictAnchor;
  const thinAnchor =
    anchor !== null && anchor.applied && anchor.asks.length <= ANCHOR_THIN_MAX_ASKS;
  const { band } = input;
  if (band === null && anchor?.applied === true && !thinAnchor) {
    return silent(
      `${String(anchor.asks.length)} identical items ask at least twice what similar ones cost — no price to hold yours against`,
    );
  }
  if ((input.status === 'insufficient_data' && !thinAnchor) || band === null) {
    return silent(
      band === null
        ? 'too few comparables for a band'
        : 'no fresh asks — the band describes stale listings, not a price',
    );
  }
  const lower = lowerRollsSilence(input);
  if (lower !== null) {
    return lower;
  }
  if (input.trashMax !== null && band.low <= input.trashMax) {
    return silent('the market clears this at a chaos — not worth relisting');
  }
  if (input.ask === null || !Number.isFinite(input.ask)) {
    return silent('no readable ask on this listing');
  }
  return thinAnchor ? thinOf(anchor.asks) : againstBand(input, input.ask, band);
};

const thinOf = (asks: readonly number[]): Verdict => {
  const n = asks.length;
  const named = asks.map((chaos) => `${String(Math.round(chaos))}c`).join(', ');
  return {
    action: 'thin',
    reason: `the band stands on ${String(n)} stranger ask${n === 1 ? '' : 's'} (${named}) — too few to price against`,
    target: null,
  };
};

/** The ask against the run's price and the band's high: the target is the price, what the item likely sells at. */
const againstBand = (
  input: VerdictInput,
  ask: number,
  { price, low, high }: PricedBand,
): Verdict => {
  const target = { amount: price, currency: input.unit };
  if (ask > high) {
    return { action: 'overpriced', reason: '', target };
  }
  if (ask >= price) {
    return { action: 'ok', reason: '', target: null };
  }
  const unsold = input.unsoldHours;
  if (unsold !== null && unsold >= UNSOLD_MIN_HOURS) {
    return {
      action: 'unsold',
      reason: `unsold for ${daysAndHours(unsold)} at or under the ${price < low ? 'price' : "band's low"} (${String(Math.round(price))}${UNIT_MARK[input.unit]}) — the market did not take it there; no raise advised`,
      target: null,
    };
  }
  return { action: 'underpriced', reason: '', target };
};

/** The verdict over the listing's newest run. A run-less listing, or a currency the rates cannot read, is silent. */
export const repriceVerdict = (v: {
  readonly run: VerdictRun | null;
  readonly ask: { readonly amount: number | null; readonly currency: string | null } | null;
  readonly underLowSinceMs: number | null;
  readonly nowMs: number;
}): Verdict => {
  const { run, ask } = v;
  if (run === null) {
    return silent('not priced yet');
  }
  const currency = ask?.currency ?? 'chaos';
  const convert = (chaos: number): number | null => inAskCurrency(chaos, currency, run.rates);
  if (!isAskCurrency(currency) || convert(1) === null) {
    return silent('no readable ask on this listing');
  }
  // The game's own trash bound (the policy): PoE1's 2 chaos is ~140 exalted in PoE2, where a chaos is no small coin.
  const ceiling = policyOf(run.game).trashMaxChaos;
  const trashMax = ceiling === null ? null : convert(ceiling);
  return verdictOf({
    ask: ask?.amount ?? null,
    unit: currency,
    band: pricedBandIn(run, currency),
    trashMax,
    status: run.status,
    populationSwap: run.populationSwap,
    droppedMods: run.droppedMods,
    strictAnchor: run.strictAnchor,
    ...(run.lowerRolls === undefined ? {} : { lowerRolls: run.lowerRolls }),
    unsoldHours: v.underLowSinceMs === null ? null : (v.nowMs - v.underLowSinceMs) / HOUR_MS,
  });
};
