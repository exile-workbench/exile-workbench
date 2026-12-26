// S19 R7 (amended 13.12.2026): the kinds searched by game-data's own exact filters, EE2's preset of them failing for want of a
// rarity: a Wombgift, a trial coin by its type and area level, a soul core or a rune by its name: ownFilters.
import type { Result } from '@exile-workbench/contracts';
import type { PricingInput } from '@exile-workbench/pricing';
import { copyPlateOf } from './exchange.ts';
import type { ItemRefusal, UnknownModifier } from './refusals.ts';
import { pricingFilters } from './search-filters.ts';
import { AREA_LEVEL, unsearchedLines } from './unsearched-lines.ts';
import { levelAfter, wombgiftFilters } from './wombgift.ts';

type Filters = PricingInput['filters'];

// EE2's ItemCategory of a Wombgift (S19 R7).
const WOMBGIFT = 'BrequelFruit';
// EE2's craftable category of a soul core, a rune and an idol.
const SOCKETABLE = 'SoulCore';
const TEST_OF_TIME = 'Test of Time Barya';
const ULTIMATUM = 'Inscribed Ultimatum';
// The area level each ascendancy point starts at (EE2 create-item-filters.ts ASCENDANCY_POINTS). The same levels decide the
// number of trials, so it needs no search of its own.
const POINT_LEVELS: Readonly<Record<string, readonly number[]>> = {
  'Djinn Barya': [1, 45, 60, 75],
  [ULTIMATUM]: [1, 60, 75],
} as const;
// The lines of an Ultimatum's trial section the search holds. EE2 reads its end there too (`Deadly`, by the line's start) and
// leaves it out of the search; a reward or a sacrifice would stand there unread.
const SEARCHED_LINES: readonly string[] = [AREA_LEVEL, 'Number of Trials: '] as const;

/** Its type alone, no rarity, no category. */
const nameFilters = (refName: string): Filters =>
  pricingFilters({ searchExact: { baseType: refName, baseTypeTrade: refName } });

/**
 * The type and the area level; a copy with no positive area level refuses. A Test of Time Barya takes its level as a
 * minimum. A coin that awards ascendancy points takes EE2's two ends: the first level of its points, and its own level,
 * for a lower level of the same points is the easier trial.
 */
const trialFilters = (refName: string, itemText: string): Result<Filters, ItemRefusal> => {
  const level = levelAfter(itemText, AREA_LEVEL);
  if (level === null) {
    const error = `item kind not ported: ${refName} without an area level`;
    return { ok: false, error: { reason: 'not-ported', error } };
  }
  const from = POINT_LEVELS[refName]?.findLast((start) => start <= level);
  const areaLevel = from === undefined ? { min: level, max: null } : { min: from, max: level };
  return {
    ok: true,
    value: { ...nameFilters(refName), areaLevel: { ...areaLevel, disabled: false } },
  };
};

/** The lines a coin's search leaves out: those of an Ultimatum's trial section (the one with the area level) and every modifier line. */
const coinLines = (refName: string, itemText: string): UnknownModifier[] =>
  unsearchedLines(copyPlateOf(itemText)?.rest ?? [], (text, section) =>
    refName === ULTIMATUM &&
    section.some((line) => line.startsWith(AREA_LEVEL)) &&
    !SEARCHED_LINES.some((known) => text.startsWith(known))
      ? 'trial'
      : null,
  );

export type OwnFilters = {
  readonly path: 'wombgift' | 'trial-coin' | 'socketable';
  readonly filters: Result<Filters, ItemRefusal>;
  /** The lines its warning names: a Wombgift's that EE2 maps to no stat, a coin's unsearched lines. */
  readonly ignored: readonly UnknownModifier[];
};

type Craftable = { readonly category: string } | undefined;

/** A soul core, a rune or an idol by EE2's record; one with an exchange record is routed before it is asked. */
export const isSocketable = (craftable: Craftable): boolean => craftable?.category === SOCKETABLE;

/** The search path and the filters (or the refusal) of such a copy; null for any other item. */
export const ownFilters = (
  item: {
    readonly category?: string | undefined;
    readonly info: {
      readonly refName: string;
      readonly craftable?: Craftable;
    };
    readonly unknownModifiers: readonly UnknownModifier[];
  },
  itemText: string,
): OwnFilters | null => {
  const { refName, craftable } = item.info;
  if (item.category === WOMBGIFT) {
    return {
      path: 'wombgift',
      filters: wombgiftFilters(refName, itemText),
      ignored: item.unknownModifiers,
    };
  }
  if (refName === TEST_OF_TIME || Object.hasOwn(POINT_LEVELS, refName)) {
    return {
      path: 'trial-coin',
      filters: trialFilters(refName, itemText),
      ignored: coinLines(refName, itemText),
    };
  }
  // An exchange record is routed before this one: what is left sells by listings alone.
  return isSocketable(craftable)
    ? {
        path: 'socketable',
        filters: { ok: true, value: nameFilters(refName) },
        ignored: [],
      }
    : null;
};
