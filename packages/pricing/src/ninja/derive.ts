// derivePriceTable (S8 R11-R14, S17 R7, R9, R11, R12, S37 R11): the one derivation of a pass's price table, run once at write:
// the core rates guarded, every body read in divines at the guarded rate (an exalted-quoted pass the guard clamps fails
// closed), then the exchange lines with the spike guard, then the unique lines (never spike-guarded, never in `lines` or `byTradeId`).
import {
  NINJA_TYPES,
  isUniqueType,
  type CurrencyId,
  type NinjaExchangeType,
  type NinjaPriceTable,
  type NinjaStashOverview,
  type NinjaUniqueLine,
  type NinjaUniqueType,
} from '@exile-workbench/contracts';
import { guardCoreRates } from './core-guard.ts';
import {
  exaltedPerDivineOf,
  isExaltedQuoted,
  isPositive,
  passInDivines,
  type PassBody,
} from './rebase.ts';
import { applySpikeGuard } from './spike-guard.ts';
import { isThinLine, isThinUniqueLine } from './thin.ts';

type Lines = NinjaPriceTable['lines'];
type Line = Lines[string];

type ExchangeBody = Extract<PassBody, { readonly type: NinjaExchangeType }>;
type UniqueBody = Extract<PassBody, { readonly type: NinjaUniqueType }>;

type DeriveInput = {
  /** The pass's overviews, each checked by `checkAnswer` (R7), Currency among them. */
  readonly bodies: readonly PassBody[];
  readonly currencySha256: string;
  /** Trade id to the `refName` of its Currency-overview item. */
  readonly tradeTagToRefName: ReadonlyMap<CurrencyId, string>;
  /** The 6 newest earlier rows' parsed `prices` (v1 upgraded), newest first, `null` for a row that does not read. */
  readonly history: readonly (NinjaPriceTable | null)[];
  /** S37 R11 (review NC1): the exalted-quoted types the caller left out of the pass at a clamped rate, carried on. */
  readonly rebaseRefused?: NonNullable<NinjaPriceTable['rebaseRefused']>;
};

const isCoreId = (id: string): boolean => id === 'chaos' || id === 'divine' || id === 'exalted';

const inTableOrder = (bodies: readonly PassBody[]): PassBody[] =>
  bodies.toSorted((a, b) => NINJA_TYPES.indexOf(a.type) - NINJA_TYPES.indexOf(b.type));

const isUniqueBody = (body: PassBody): body is UniqueBody => isUniqueType(body.type);
const isExchangeBody = (body: PassBody): body is ExchangeBody => !isUniqueType(body.type);

/** S37 R11: the pass's own exalted per divine, from its Currency body; null with none (ratesOf then refuses the pass). */
const passRateOf = (bodies: readonly PassBody[]): number | null => {
  const currency = bodies.find((b): b is ExchangeBody => b.type === 'Currency');
  return currency === undefined ? null : exaltedPerDivineOf(currency.overview);
};

/** S37 R11: the pass's bodies at a rate; with none the pass is left as is and ratesOf refuses it. */
const atRate = (bodies: readonly PassBody[], exaltedPerDivine: number | null): PassBody[] =>
  exaltedPerDivine === null ? [...bodies] : passInDivines(bodies, exaltedPerDivine);

/** Review C1: a re-based pass whose exalted rate the core guard clamped is never stored at either rate. */
const refuseClamped = (
  types: readonly string[],
  guarded: ReturnType<typeof guardCoreRates>,
): void => {
  if (types.length > 0 && guarded.core?.exalted !== undefined) {
    throw new Error(
      `derivePriceTable: ${types.join(', ')} quoted in exalted at a rate the core guard clamps is not re-based. Fix: refuse the pass with rebaseRefusal before deriving it.`,
    );
  }
};

/** R7 lets no pass without these rates exist: a pass that lacks them is a caller's bug. */
const ratesOf = (
  bodies: readonly ExchangeBody[],
): { divineChaos: number; exaltedPerDivine: number } => {
  const rates = bodies.find((b) => b.type === 'Currency')?.overview.core?.rates;
  const divineChaos = rates?.['chaos'];
  const exaltedPerDivine = rates?.['exalted'];
  if (!isPositive(divineChaos) || !isPositive(exaltedPerDivine)) {
    throw new Error(
      'derivePriceTable: the pass holds no Currency overview with chaos and exalted rates > 0. Fix: derive only a pass checkAnswer joined.',
    );
  }
  return { divineChaos, exaltedPerDivine };
};

/** Every priced line by item name, Currency first then table order, the first overview naming a name wins. */
const linesOf = (bodies: readonly ExchangeBody[], divineChaos: number): Lines => {
  const lines = new Map<string, Line>();
  for (const { type, overview } of bodies) {
    const names = new Map((overview.items ?? []).map((item) => [item.id, item.name]));
    for (const line of overview.lines) {
      const name = names.get(line.id);
      const divines = line.primaryValue;
      if (name !== undefined && !lines.has(name) && isPositive(divines)) {
        lines.set(name, {
          type,
          divines,
          chaos: divines * divineChaos,
          thin: isThinLine(type, line),
        });
      }
    }
  }
  return Object.fromEntries(lines);
};

/** R7: a count is kept only as an integer >= 0. */
const listingCountOf = (count: number | undefined): number | null =>
  count !== undefined && Number.isInteger(count) && count >= 0 ? count : null;

type StashLine = NinjaStashOverview['lines'][number];

/** R7: a unique line with a string name, a finite price > 0 and (but for UniqueFlasks) a string base, else null. */
const uniqueLineOf = (
  type: NinjaUniqueType,
  line: StashLine,
  divineChaos: number,
): { readonly name: string; readonly line: NinjaUniqueLine } | null => {
  const byBase = type !== 'UniqueFlasks';
  const { name, primaryValue: divines, baseType } = line;
  if (name === undefined || !isPositive(divines) || (byBase && baseType === undefined)) {
    return null;
  }
  const listingCount = listingCountOf(line.listingCount);
  return {
    name,
    line: {
      type,
      variant: byBase ? (baseType ?? null) : null,
      divines,
      chaos: divines * divineChaos,
      listingCount,
      thin: isThinUniqueLine(listingCount),
    },
  };
};

/** R7: the unique lines by name, in NINJA_TYPES order then overview order. The spike guard never reads them (R9). */
const uniquesOf = (
  bodies: readonly UniqueBody[],
  divineChaos: number,
): Record<string, NinjaUniqueLine[]> => {
  const uniques = new Map<string, NinjaUniqueLine[]>();
  for (const { type, overview } of bodies) {
    for (const raw of overview.lines) {
      const kept = uniqueLineOf(type, raw, divineChaos);
      if (kept !== null) {
        uniques.set(kept.name, [...(uniques.get(kept.name) ?? []), kept.line]);
      }
    }
  }
  return Object.fromEntries(uniques);
};

/** Each mapped trade id whose `refName` names a Currency line, at that line's (guarded) divines times `divineChaos`. */
const tradeIdRates = (
  map: ReadonlyMap<CurrencyId, string>,
  lines: Lines,
  divineChaos: number,
): [string, number][] =>
  [...map].flatMap(([id, refName]): [string, number][] => {
    const line = new Map(Object.entries(lines)).get(refName);
    if (isCoreId(id) || line?.type !== 'Currency') {
      return [];
    }
    return [[id, line.divines * divineChaos]];
  });

export const derivePriceTable = ({
  bodies,
  currencySha256,
  tradeTagToRefName,
  history,
  rebaseRefused,
}: DeriveInput): NinjaPriceTable => {
  const original = inTableOrder(bodies);
  const types = original.filter((b) => isExaltedQuoted(b.overview)).map((b) => b.type);
  // R12, review C1: the core guard runs first, on the core rates read at the pass's own raw rate; a re-based pass it
  // clamps fails closed, any other pass is read at the guarded rate, so every derived number uses it.
  const raw = atRate(original, passRateOf(original)).filter(isExchangeBody);
  const guarded = guardCoreRates({ ...ratesOf(raw), history });
  refuseClamped(types, guarded);
  const { divineChaos, exaltedPerDivine } = guarded;
  const ordered = passInDivines(original, exaltedPerDivine);
  const exchange = ordered.filter(isExchangeBody);
  const rebased = types.length === 0 ? null : { exaltedPerDivine, types };
  const exaltedChaos = divineChaos / exaltedPerDivine;
  const lines = applySpikeGuard(linesOf(exchange, divineChaos), history, divineChaos);
  const byTradeId: [string, number][] = [
    ['chaos', 1],
    ['divine', divineChaos],
    ['exalted', exaltedChaos],
    ...tradeIdRates(tradeTagToRefName, lines, divineChaos),
  ];
  return {
    v: 2,
    divineChaos,
    exaltedPerDivine,
    exaltedChaos,
    byTradeId: Object.fromEntries(byTradeId.toSorted(([a], [b]) => (a < b ? -1 : 1))),
    lines,
    readTypes: ordered.map((b) => b.type),
    currencySha256,
    uniques: uniquesOf(ordered.filter(isUniqueBody), divineChaos),
    ...(guarded.core === undefined ? {} : { core: guarded.core }),
    ...(rebased === null ? {} : { rebased }),
    ...(rebaseRefused === undefined ? {} : { rebaseRefused }),
  };
};
