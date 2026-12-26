// The 11 bank families in wire order (R1) and each one's starting windows: cold seed, measured seed or static `self` rows (R7, R8); S48 R23's table adds the plugin families declared at start.
import type { Family } from '@exile-workbench/contracts';
import {
  isPluginFamily,
  type BuiltInFamily,
  type PluginFamily,
} from '@exile-workbench/contracts/plugins';
import {
  CDN_WINDOWS,
  CHARACTER_SEED,
  COLD_SEED_MAX,
  COLD_SEED_PERIOD_MS,
  COLD_SEED_TIMEOUT_MS,
  NINJA_BUILDS_WINDOWS,
  NINJA_WINDOWS,
  STASH_ITEMS_SEED,
} from './constants.ts';
import type { WindowSpec } from './window.ts';

/** The family wire names in R1 order (`Limits.cs:118-146`). */
export const FAMILIES: readonly BuiltInFamily[] = [
  'search',
  'fetch',
  'exchange',
  'history',
  'trade-data',
  'ninja',
  'cdn',
  'stash-items',
  'character',
  'ninja-builds',
  'character-poe2',
] as const;

// One window of 1 per 5000 ms, rule empty (R7, `Limits.cs:193-195`).
const COLD_SEED = [
  { rule: '', max: COLD_SEED_MAX, periodMs: COLD_SEED_PERIOD_MS, timeoutMs: COLD_SEED_TIMEOUT_MS },
] as const;

// Every family gets a row: the Record type refuses a missing one. The first answer with windows replaces any of them (R5).
const SEEDS = {
  search: COLD_SEED,
  fetch: COLD_SEED,
  exchange: COLD_SEED,
  history: COLD_SEED,
  'trade-data': COLD_SEED,
  ninja: NINJA_WINDOWS,
  cdn: CDN_WINDOWS,
  'stash-items': STASH_ITEMS_SEED,
  character: CHARACTER_SEED,
  'ninja-builds': NINJA_BUILDS_WINDOWS,
  'character-poe2': COLD_SEED,
} as const satisfies Readonly<Record<BuiltInFamily, readonly WindowSpec[]>>;

const isBuiltIn = (family: Family): family is BuiltInFamily => Object.hasOwn(SEEDS, family);

/** The windows a built-in family starts with before any answer (R7, R8); a plugin family's are its table's. */
export const seedWindowsFor = (family: Family): readonly WindowSpec[] =>
  isBuiltIn(family) ? SEEDS[family] : [];

const goodWindow = (w: WindowSpec): boolean =>
  typeof w.rule === 'string' &&
  Number.isInteger(w.max) &&
  w.max >= 1 &&
  Number.isInteger(w.periodMs) &&
  w.periodMs >= 1 &&
  Number.isInteger(w.timeoutMs) &&
  w.timeoutMs >= 0;

/** S48 R23: one bank's families, the built-in ones in R1 order then the plugin families declared at start. */
export type FamilyTable = {
  readonly families: () => readonly Family[];
  readonly has: (family: Family) => boolean;
  readonly seedWindowsFor: (family: Family) => readonly WindowSpec[];
  /** The rule it refuses with, or null once declared. */
  readonly declare: (family: string, window: WindowSpec) => string | null;
};

export const createFamilyTable = (): FamilyTable => {
  const declared = new Map<PluginFamily, readonly WindowSpec[]>();
  return {
    families: () => [...FAMILIES, ...declared.keys()],
    has: (family) => isBuiltIn(family) || declared.has(family),
    seedWindowsFor: (family) => (isBuiltIn(family) ? SEEDS[family] : (declared.get(family) ?? [])),
    declare: (family, window) => {
      if (!isPluginFamily(family)) {
        return 'name not plugin.<plugin>.<name>';
      }
      if (declared.has(family)) {
        return 'name repeated';
      }
      if (!goodWindow(window)) {
        return 'window refused';
      }
      declared.set(family, [window]);
      return null;
    },
  };
};
