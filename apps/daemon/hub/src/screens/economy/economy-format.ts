// The Economy screen's text rules (S15c R24, R25, R26, R29): block labels and hues, the rail, PoE2 amounts and the 7-day percentage.
import type { EconomyAnswer, EconomyCategory, HubGame } from '@exile-workbench/contracts';
import { groupedAmount, MINUS, MISSING, numberText, placesOf } from '../shared/text.ts';

export type Poe2Unit = 'div' | 'ex' | 'c';

export const POE2_UNITS: readonly Poe2Unit[] = ['div', 'ex', 'c'] as const;

/** Each game's units: PoE1's pass carries no exalted rate (S31 R9). */
export const UNITS_OF: Readonly<Record<HubGame, readonly Poe2Unit[]>> = {
  poe1: ['div', 'c'],
  poe2: POE2_UNITS,
} as const;

/** The rail's first entry: every block. */
const ALL = 'all';

export const THIN_TIP =
  'poe.ninja saw too few listings or trades to trust this price, so the All view leaves it out';

/** The PoE2 type names (S8's 15 exchange types, S17's 8 unique types) as the rail reads them. */
const LABELS: Readonly<Record<string, string>> = {
  all: 'All',
  Currency: 'Currency',
  Fragments: 'Fragments',
  Abyss: 'Abyss',
  UncutGems: 'Uncut gems',
  LineageSupportGems: 'Lineage support gems',
  Essences: 'Essences',
  SoulCores: 'Soul cores',
  Idols: 'Idols',
  Runes: 'Runes',
  Ritual: 'Ritual',
  Expedition: 'Expedition',
  Delirium: 'Delirium',
  Breach: 'Breach',
  Verisium: 'Verisium',
  Forgemarks: 'Forgemarks and bloodmarks',
  UniqueWeapons: 'Unique weapons',
  UniqueArmours: 'Unique armours',
  UniqueAccessories: 'Unique accessories',
  UniqueFlasks: 'Unique flasks',
  UniqueCharms: 'Unique charms',
  UniqueJewels: 'Unique jewels',
  UniqueSanctumRelics: 'Unique sanctum relics',
  UniqueTablets: 'Unique tablets',
} as const;

const CYAN = 'var(--w-cat-cyan)';
const SLATE = 'var(--w-cat-slate)';
const BLUE = 'var(--w-cat-blue)';
const NEUTRAL = 'var(--w-text-2)';

/** R24: the currency-like exchange blocks cyan, the two gem blocks slate; `Unique*` is blue by prefix. */
const HUES: Readonly<Record<string, string>> = {
  Currency: CYAN,
  Fragments: CYAN,
  Abyss: CYAN,
  Essences: CYAN,
  SoulCores: CYAN,
  Idols: CYAN,
  Runes: CYAN,
  Ritual: CYAN,
  Expedition: CYAN,
  Delirium: CYAN,
  Breach: CYAN,
  UncutGems: SLATE,
  LineageSupportGems: SLATE,
} as const;

/** A known key's label, else the key split on its humps with the tail lower-cased. */
export const categoryLabel = (key: string): string =>
  LABELS[key] ??
  key
    .replace(/([a-z0-9])([A-Z])/gu, '$1 $2')
    .split(' ')
    .map((w, i) => (i === 0 ? w : w.toLowerCase()))
    .join(' ');

export const categoryHue = (key: string): string =>
  HUES[key] ?? (key.startsWith('Unique') ? BLUE : NEUTRAL);

/** R24: All first with the lines the All view shows, then every block by lines, most first. */
export const railOf = (
  categories: readonly EconomyCategory[],
): { readonly category: string; readonly lines: number }[] => [
  { category: ALL, lines: categories.reduce((sum, c) => sum + c.lines - c.thin, 0) },
  ...categories
    .map((c) => ({ category: c.category, lines: c.lines }))
    .toSorted((a, b) => b.lines - a.lines),
];

/** Chaos per unit: null when the answer carries no such rate. */
export const unitChaos = (unit: Poe2Unit, answer: EconomyAnswer): number | null => {
  switch (unit) {
    case 'div':
      return answer.divineChaos;
    case 'ex':
      return answer.exaltedChaos;
    case 'c':
      return 1;
  }
};

// Under this a positive price would round to 0.
const LEAST = 0.01;

/** The Price cell (R25): the amount in the shown unit, two decimals at most, digits grouped. */
export const priceText = (chaos: number, perUnit: number, unit: Poe2Unit): string => {
  const v = chaos / perUnit;
  return v > 0 && v < LEAST
    ? `<${String(LEAST)} ${unit}`
    : `${numberText(v, Math.min(2, placesOf(v)))} ${unit}`;
};

/** R25's text: digits grouped by `,`, trailing zeros dropped, the minus U+2212, a space, then the unit. */
export const formatUnitAmount = (
  chaos: number,
  perUnit: number | null,
  unit: Poe2Unit,
): string | null => (perUnit === null ? null : `${groupedAmount(chaos / perUnit)} ${unit}`);

/** R26: `1 div = <chaos> or <ex>`, the ex part only when the pass carries its rate. */
export const rateLine = (answer: EconomyAnswer): string | null => {
  if (answer.divineChaos === null) {
    return null;
  }
  const chaos = formatUnitAmount(answer.divineChaos, 1, 'c') ?? '';
  const ex = formatUnitAmount(answer.divineChaos, answer.exaltedChaos, 'ex');
  return ex === null ? `1 div = ${chaos}` : `1 div = ${chaos} or ${ex}`;
};

const PCT_CAP = 999;

const signOf = (pct: number): string => {
  if (pct > 0) {
    return '+';
  }
  return pct < 0 ? MINUS : '';
};

const signedPct = (pct: number): string => `${signOf(pct)}${numberText(Math.abs(pct), 1)} %`;

/** R29: one decimal at most, the sign, capped at ±999, the missing mark for no change known. */
export const formatPct = (pct: number | null): string => {
  if (pct === null) {
    return MISSING;
  }
  if (pct > PCT_CAP) {
    return `over ${String(PCT_CAP)} %`;
  }
  return pct < -PCT_CAP ? `under ${MINUS}${String(PCT_CAP)} %` : signedPct(pct);
};

/** The exact number for the Tooltip of a capped percentage, else null. */
export const capPct = (pct: number | null): string | null =>
  pct !== null && Math.abs(pct) > PCT_CAP ? signedPct(pct) : null;

export const pctTone = (pct: number | null): 'pos' | 'danger' | 'muted' => {
  if (pct === null || pct === 0) {
    return 'muted';
  }
  return pct > 0 ? 'pos' : 'danger';
};
