// The amounts of a card: a price in the largest unit it reaches with the smaller ones after it, made from the
// chaos amounts and the rates of the check itself, or as its shown block has it where the game's adapter does not convert.
// Pure: no Vue. Exports pricedIn, moneyOf, bracketsOf.
import type {
  Band,
  Chaos,
  PriceAnswer,
  PriceProgress,
  Rates,
  Shown,
  ShownAlt,
  ShownRange,
  ShownUnit,
} from '@exile-workbench/contracts';
import { isUnderStep, shownAmount, shownStep } from '@exile-workbench/contracts/shown-amount';

/** An amount and what stands in brackets after it, largest unit first; `under`: raised to the smallest step. */
export type Priced = ShownAlt & { readonly under: boolean; readonly others: readonly ShownAlt[] };

/** `waits`: its low stands over the price, an ask for somebody who can wait. */
type CardBand = ShownRange & { readonly unit: ShownUnit; readonly waits: boolean };

/** `each` and `band` name their own unit when `converted`: it need not be the headline's. */
export type CardMoney = {
  readonly headline: Priced;
  /** The price of one of a stack, null for a single item. */
  readonly each: Priced | null;
  readonly band: CardBand | null;
  /** The market asks in the band's unit, null = as the shown block has them (an answer without their chaos amount). */
  readonly asks: ShownAlt | null;
  readonly converted: boolean;
};

/** Digits that count in a bracket: 1810, never 1808 beside `1.5 divine`; within 0.5 %. */
const DIGITS = 3;

type Unit = { readonly unit: ShownUnit; readonly rate: number };
const CHAOS = { unit: 'chaos', rate: 1 } as const satisfies Unit;

/** The units the run has a rate for, dearest first. */
const unitsOf = ({ divine, exalted }: Rates): readonly Unit[] => {
  const units: readonly Unit[] = [
    { unit: 'divine', rate: divine },
    CHAOS,
    ...(exalted === undefined ? [] : [{ unit: 'exalted', rate: exalted } as const]),
  ];
  return units.toSorted((a, b) => b.rate - a.rate);
};

/** A chaos amount in the largest unit of which it is at least 1, else in the smallest. */
export const pricedIn = (chaos: Chaos, rates: Rates): Priced => {
  const units = unitsOf(rates);
  const [head = units.at(-1) ?? CHAOS, ...smaller] = units.filter(({ rate }) => chaos >= rate);
  return {
    unit: head.unit,
    amount: shownAmount(head.unit, chaos / head.rate),
    under: isUnderStep(chaos / head.rate),
    others: smaller.map(({ unit, rate }) => ({
      unit,
      amount: Number(shownAmount(unit, chaos / rate).toPrecision(DIGITS)),
    })),
  };
};

/** What the shown block was made from. */
type Source = {
  readonly answer: Pick<PriceAnswer, 'price' | 'band' | 'rates' | 'stack' | 'marketAsks'> | null;
  readonly progress: Pick<PriceProgress, 'provisional'> | null;
};
type ChaosMoney = {
  readonly price: Chaos;
  readonly band: Band | null;
  readonly rates: Rates;
  readonly marketAsks?: Chaos;
  readonly total?: Chaos;
};

/** The chaos amounts to convert, null where there are none: a frame of an older daemon. */
const chaosOf = ({ answer, progress }: Source): ChaosMoney | null => {
  if (answer === null) {
    return progress?.provisional?.chaos ?? null;
  }
  const { price, band, rates, stack, marketAsks } = answer;
  return price === null
    ? null
    : {
        ...{ price: price.amount, band, rates },
        ...(marketAsks === undefined ? {} : { marketAsks }),
        ...(stack === undefined ? {} : { total: stack.total }),
      };
};

/** The band beside the price it belongs to: it waits when its low is over the price by more than one step of its rounding (`shownAmount`). */
const cardBand = ({ low, high }: ShownRange, { amount, unit }: ShownAlt): CardBand => {
  // In whole tenths: 3.1 - 3 is a little over 0.1 in floating point.
  const tenths = (value: number): number => Math.round(value * 10);
  return { low, high, unit, waits: tenths(low - amount) > tenths(shownStep(unit, low)) };
};

const convertedOf = ({ price, band, rates, marketAsks, total }: ChaosMoney): CardMoney => {
  const one = pricedIn(price, rates);
  const per = unitsOf(rates).find(({ unit }) => unit === one.unit)?.rate ?? 1;
  const inUnit = (chaos: Chaos): number => shownAmount(one.unit, chaos / per);
  return {
    headline: total === undefined ? one : pricedIn(total, rates),
    each: total === undefined ? null : one,
    band: band === null ? null : cardBand({ low: inUnit(band.low), high: inUnit(band.high) }, one),
    asks: marketAsks === undefined ? null : { amount: inUnit(marketAsks), unit: one.unit },
    converted: true,
  };
};

const asShown = (
  shown: Pick<Shown, 'unit' | 'priceUnder' | 'band' | 'stack' | 'alt'>,
  price: number,
): CardMoney => {
  const { unit, band, stack, alt } = shown;
  const one = { unit, amount: price, under: shown.priceUnder === true, others: [] };
  return {
    headline:
      stack === undefined
        ? { ...one, others: alt === undefined ? [] : [alt] }
        : { ...one, amount: stack.total, under: false },
    each: stack === undefined ? null : one,
    band: band === null ? null : cardBand(band, one),
    asks: null,
    converted: false,
  };
};

/** The amounts of the shown block to draw (`shownOf`), as it has them when `from` is null; null when it has no price. */
export const moneyOf = (shown: Omit<Shown, 'info'>, from: Source | null): CardMoney | null => {
  if (shown.price === null) {
    return null;
  }
  const chaos = from === null ? null : chaosOf(from);
  return chaos === null ? asShown(shown, shown.price) : convertedOf(chaos);
};

/** The amounts in brackets as words, ` (60 chaos,` then ` 1800 exalted)`: the leading space is for a copied text. */
export const bracketsOf = (
  others: readonly ShownAlt[],
  unitName: (unit: ShownUnit) => string,
): readonly (ShownAlt & { readonly text: string })[] =>
  others.map(({ amount, unit }, i) => ({
    ...{ amount, unit },
    text: `${i === 0 ? ' (' : ' '}${String(amount)} ${unitName(unit)}${i === others.length - 1 ? ')' : ','}`,
  }));
