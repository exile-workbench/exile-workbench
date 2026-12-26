// The exalted re-base (S37 R11): an overview poe.ninja quotes in exalted is read in divines at its own pass's
// exalted per divine (the Currency overview's divine row), never another pass's rate. A divine overview is returned as is.
import {
  isUniqueType,
  type NinjaExchangeOverview,
  type NinjaExchangeType,
  type NinjaPriceTable,
  type NinjaStashOverview,
  type NinjaUniqueType,
} from '@exile-workbench/contracts';

const DIVINE = 'divine';
const EXALTED = 'exalted';

/**
 * An exalted is always worth less than a divine, so a divine row of 1 or less is another unit (divines per exalted, 0.0025
 * for 400) read the wrong way round (review C2).
 */
const MIN_EXALTED_PER_DIVINE = 1;

/**
 * The recorded divine-quoted answer (Forbidden Rites, 11.10.2026) holds 761.1 exalted per divine. A first pass has no
 * history for the core guard, so a row more than three orders of magnitude above it (761.1 x 1000 ~ 761100, rounded up
 * to 1000000) is refused as a broken row rather than priced (review C2). Known limit (review NW2, S37 Live checks owed):
 * below it, a self-consistent extreme row passes until the core guard has 3 history points.
 */
const MAX_EXALTED_PER_DIVINE = 1_000_000;

/**
 * The divine row (exalted per divine) and `core.rates.divine` (divines per exalted) are one snapshot's two sides: in the
 * recorded divine-quoted answer the exalted line times `rates.exalted` is 0.001314 x 761.1 = 1.0001. 5 % leaves room for
 * rounding and a slightly stale row; a unit mix-up is off by the square of the rate and never passes (review C2).
 */
const INVERSE_TOLERANCE = 0.05;

type Core = NonNullable<NinjaExchangeOverview['core']>;

/** One body of a pass: an exchange overview or a unique type's stash overview, with its type. */
export type PassBody =
  | { readonly type: NinjaExchangeType; readonly overview: NinjaExchangeOverview }
  | { readonly type: NinjaUniqueType; readonly overview: NinjaStashOverview };

type UniqueBody = Extract<PassBody, { readonly type: NinjaUniqueType }>;

/** A rate or price that can be read: finite and > 0 (the one copy: check-answer and derive read it too). */
export const isPositive = (value: number | undefined): value is number =>
  value !== undefined && Number.isFinite(value) && value > 0;

/** True for an overview whose numbers are exalted: it is re-based before any of them is read. */
export const isExaltedQuoted = (overview: {
  readonly core?: { readonly primary?: string };
}): boolean => overview.core?.primary === EXALTED;

/** An exalted per divine inside the bounds above, whichever way the Currency is quoted. */
const isInBounds = (exaltedPerDivine: number | undefined): exaltedPerDivine is number =>
  isPositive(exaltedPerDivine) &&
  exaltedPerDivine > MIN_EXALTED_PER_DIVINE &&
  exaltedPerDivine <= MAX_EXALTED_PER_DIVINE;

/** The divine row of an exalted-quoted Currency, read only inside its bounds and with a matching inverse rate. */
const divineRowOf = (currency: NinjaExchangeOverview): number | null => {
  const row = currency.lines.find((line) => line.id === DIVINE)?.primaryValue;
  const inverse = currency.core?.rates?.[DIVINE];
  if (!isInBounds(row) || !isPositive(inverse)) {
    return null;
  }
  return Math.abs(row * inverse - 1) <= INVERSE_TOLERANCE ? row : null;
};

/**
 * `core.rates.exalted` of a divine-quoted Currency, inside the bounds and, when the answer has an exalted line (divines
 * per exalted), agreeing with it the way the divine row agrees with `rates.divine` (review W1). No exalted line: the rate
 * is read on its bounds alone.
 */
const divineQuotedRateOf = (currency: NinjaExchangeOverview): number | null => {
  const rate = currency.core?.rates?.[EXALTED];
  if (!isInBounds(rate)) {
    return null;
  }
  const line = currency.lines.find((l) => l.id === EXALTED);
  if (line === undefined) {
    return rate;
  }
  const inverse = line.primaryValue;
  return isPositive(inverse) && Math.abs(rate * inverse - 1) <= INVERSE_TOLERANCE ? rate : null;
};

/**
 * The pass's own exalted per divine, read from its Currency overview: `core.rates.exalted` when it is quoted in divines,
 * the divine row's `primaryValue` when it is quoted in exalted (agreeing with `core.rates.divine`), both inside the
 * bounds (a divine-quoted rate of 1 or less is divines per exalted, its inverse). Null when that number is
 * missing, not finite or out of bounds, and for any other unit: never re-based.
 */
export const exaltedPerDivineOf = (currency: NinjaExchangeOverview): number | null => {
  const primary = currency.core?.primary;
  if (primary === DIVINE) {
    return divineQuotedRateOf(currency);
  }
  return primary === EXALTED ? divineRowOf(currency) : null;
};

/** `rates[x]` is x per one primary unit: per divine it is x per exalted times exalted per divine; exalted's is the rate itself. */
const divineCore = (core: Core, exaltedPerDivine: number): Core => {
  const rates = Object.entries(core.rates ?? {})
    .filter(([id]) => id !== DIVINE && id !== EXALTED)
    .map(([id, perExalted]): [string, number] => [id, perExalted * exaltedPerDivine]);
  return {
    ...core,
    primary: DIVINE,
    rates: Object.fromEntries([...rates, [EXALTED, exaltedPerDivine]]),
  };
};

/**
 * One member of a line in divines, written only when the line holds it (an absent member stays absent). The traded
 * volume is taken to be in the primary unit like the price: an assumption until an exalted answer is recorded.
 */
const inDivines = (
  key: 'primaryValue' | 'volumePrimaryValue',
  exalted: number | undefined,
  exaltedPerDivine: number,
): Readonly<Record<string, number>> =>
  exalted === undefined ? {} : { [key]: exalted / exaltedPerDivine };

/**
 * An exchange overview quoted in exalted as the same overview in divines: every line's price and traded volume (both in
 * the primary unit) divided by the pass's exalted per divine, the core rates per divine. Any other overview is returned
 * unchanged, the same object.
 */
export const exchangeInDivines = (
  overview: NinjaExchangeOverview,
  exaltedPerDivine: number,
): NinjaExchangeOverview => {
  const { core } = overview;
  if (core === undefined || !isExaltedQuoted(overview)) {
    return overview;
  }
  return {
    ...overview,
    core: divineCore(core, exaltedPerDivine),
    lines: overview.lines.map((line) => ({
      ...line,
      ...inDivines('primaryValue', line.primaryValue, exaltedPerDivine),
      ...inDivines('volumePrimaryValue', line.volumePrimaryValue, exaltedPerDivine),
    })),
  };
};

/** A unique stash overview quoted in exalted as the same overview in divines (each line's price); any other unchanged. */
export const stashInDivines = (
  overview: NinjaStashOverview,
  exaltedPerDivine: number,
): NinjaStashOverview => {
  const { core } = overview;
  if (core === undefined || !isExaltedQuoted(overview)) {
    return overview;
  }
  return {
    ...overview,
    core: divineCore(core, exaltedPerDivine),
    lines: overview.lines.map((line) => ({
      ...line,
      ...inDivines('primaryValue', line.primaryValue, exaltedPerDivine),
    })),
  };
};

const isUniqueBody = (body: PassBody): body is UniqueBody => isUniqueType(body.type);

/** Every body of a pass in divines at one rate, in the order given: the one re-base derive and EE2's blob both use. */
export const passInDivines = (bodies: readonly PassBody[], exaltedPerDivine: number): PassBody[] =>
  bodies.map((body) =>
    isUniqueBody(body)
      ? { type: body.type, overview: stashInDivines(body.overview, exaltedPerDivine) }
      : { type: body.type, overview: exchangeInDivines(body.overview, exaltedPerDivine) },
  );

/** 1 earlier update, <n> earlier updates. */
export const passesText = (n: number): string =>
  n === 1 ? '1 earlier update' : `${String(n)} earlier updates`;

/**
 * S37 R11: the lines a price off a poe.ninja table carries: its re-base or refused re-base, and (10.12.2026) a new
 * league's exalted per divine no independent rate confirmed; none for a settled table poe.ninja quoted in divines. A
 * re-base that left Currency alone touches no rate a price converts with, so only the table names it (13.12.2026).
 */
export const rebasedWarning = (
  table: Pick<NinjaPriceTable, 'rebased' | 'rebaseRefused' | 'unconfirmed' | 'exaltedPerDivine'>,
): string[] => [
  ...(table.rebased?.types.includes('Currency') !== true
    ? []
    : [
        `poe.ninja gave ${table.rebased.types.join(', ')} prices in exalted: converted to divine at ${String(table.rebased.exaltedPerDivine)} exalted per divine of the same update`,
      ]),
  ...(table.rebaseRefused === undefined
    ? []
    : [
        `poe.ninja gave ${table.rebaseRefused.types.join(', ')} prices in exalted at ${String(table.rebaseRefused.exaltedPerDivine)} exalted per divine, over 10 times off its last 6 updates: those prices are not used`,
      ]),
  ...(table.unconfirmed === undefined
    ? []
    : [
        `poe.ninja's ${String(table.exaltedPerDivine)} exalted per divine is not confirmed: the league is new (${passesText(table.unconfirmed.earlierPasses)}), and neither the game's currency exchange nor the trade site has a rate to check it against`,
      ]),
];
