// S28 R4a: one listing mod as the advanced copy writes it, its `{ ... }` header and its roll ranges, each affix first found
// in the PoE1 table: explicitHeader, implicitHeader, veiledHeader, rangedText.
import type { Result } from '@exile-workbench/contracts';
import type { ListedAffix, ModTable, Roll } from './mod-affixes.ts';
import type { Poe1ListedItem, Poe1ModLine } from './listing-row.ts';

const TIER = /^([PSR])(0|[1-9]\d*)$/;
const VEILED_LINE = /^Veiled (Prefix|Suffix)$/;
const NUMBER = /\d+(?:\.\d+)?/g;
const STAT_NUMBER = /stat_(\d+)/;
/** A supporting gem's line: the site names its stat by the gem (`explicit.effect_4291787627`). */
const EFFECT = /\.effect_\d+$/;
/**
 * APT's `ESSENCE_MODS`: the mods whose tier 0 the copy leaves out (`pob1: spec/System/TestItemParse_spec.lua`
 * `{ Prefix Modifier "Essences" — Damage, ... }`).
 */
const ESSENCE_NAMES: readonly string[] = Object.freeze(['of the Essence', 'Essences']);
const AFFIXED: readonly string[] = Object.freeze(['Magic', 'Rare']);
const SIDE_WORDS = { P: 'Prefix', S: 'Suffix' } as const;
const KIND_WORDS: Readonly<Record<string, string>> = Object.freeze({
  crafted: 'Master Crafted ',
  fractured: 'Fractured ',
});

const refuse = (error: string): Result<never, string> => ({ ok: false, error });

/** A roll range as the row gives it, signs kept. */
type Span = { readonly min: string; readonly max: string };

const spansOf = (line: Poe1ModLine): readonly Span[] => line.mods?.[0]?.magnitudes ?? [];

const isFixed = (span: Span): boolean => Number(span.min) === Number(span.max);

/**
 * A range from below zero to zero or above (Ventor's Gamble `+(-40-40)%`): the text shows one unsigned number for both
 * signs, so neither the shown value nor its range can be told from the row.
 */
const isMixed = ({ min, max }: Span): boolean => Number(min) < 0 !== Number(max) < 0;

/**
 * Whether the copy marks the line `Unscalable Value`, null where no source says: a granted or supporting skill's line is
 * always marked (the 12 of the old corpus's advanced copies), any other, rolling or fixed, as PoB scales it. The mark can
 * change the search of a rolling line too (a local defence's).
 */
export const unscalable = (line: Poe1ModLine, text: string, table: ModTable): boolean | null => {
  const scales = table.scales(text);
  return EFFECT.test(line.hash ?? '') || (scales === null ? null : !scales);
};

/** A same-sign range as the text shows it: a negated wording (`60% reduced`) shows the positive number. */
const unsigned = (value: string): string => value.replace(/^-/, '');

/**
 * The range as the copy writes it, low end first: a number shown with a minus keeps its ends' signs (`-23(-30--20)%`), a
 * negated wording's row gives `-25` to `-20` for `(20-25)`.
 */
const shownRange = ({ min, max }: Span, o: { readonly minus: boolean }): string => {
  const [a, b] = o.minus ? [min, max] : [unsigned(min), unsigned(max)];
  return Number(a) <= Number(b) ? `${a}-${b}` : `${b}-${a}`;
};

const rollOf = ({ min, max }: Span): Roll => {
  const [a, b] = [Number(unsigned(min)), Number(unsigned(max))];
  return a <= b ? [a, b] : [b, a];
};

/** Every way `ranges` roll ranges read `numbers` numbers in order, as the index of each range's number. */
const alignments = (numbers: number, ranges: number, from = 0): number[][] =>
  ranges === 0
    ? [[]]
    : Array.from({ length: Math.max(0, numbers - from - ranges + 1) }, (_, i) => from + i).flatMap(
        (first) => alignments(numbers, ranges - 1, first + 1).map((rest) => [first, ...rest]),
      );

/** The one reading of the line's numbers by its ranges; `outside` keeps a value its range does not hold. */
const readingOf = (
  numbers: readonly number[],
  rolls: readonly Roll[],
  o: { readonly outside: boolean },
): Result<readonly number[], string> => {
  const all = alignments(numbers.length, rolls.length);
  const fits = all.filter((places) =>
    rolls.every(([low, high], i) => {
      const value = numbers[places[i] ?? -1] ?? NaN;
      return value >= low && value <= high;
    }),
  );
  const usable = fits.length === 0 && o.outside ? all : fits;
  const [only, ...more] = usable;
  if (only === undefined) {
    return refuse('a value outside its roll range');
  }
  return more.length === 0
    ? { ok: true, value: only }
    : refuse('a roll range that reads two numbers');
};

/** The line's text with each rolled number followed by its range, a fixed number by none. */
export const rangedText = (
  line: Poe1ModLine,
  text: string,
  o: { readonly outside: boolean },
): Result<string, string> => {
  const spans = spansOf(line);
  if (spans.some(isMixed)) {
    return refuse('a roll range whose ends differ in sign');
  }
  if (spans.every(isFixed)) {
    return { ok: true, value: text };
  }
  const numbers = [...text.matchAll(NUMBER)].map((m) => Number(m[0]));
  const reading = readingOf(numbers, spans.map(rollOf), o);
  if (!reading.ok) {
    return reading;
  }
  let index = -1;
  const value = text.replace(NUMBER, (number, at: number) => {
    index += 1;
    const span = spans[reading.value.indexOf(index)];
    return span === undefined || isFixed(span)
      ? number
      : `${number}(${shownRange(span, { minus: text[at - 1] === '-' })})`;
  });
  return { ok: true, value };
};

type Named = { readonly name: string; readonly tier: string; readonly level: number };

const affixOf = (mods: readonly Poe1ModLine[], mod: Named): Result<ListedAffix, string> => {
  const read = TIER.exec(mod.tier);
  if (read === null) {
    return refuse(`a tier that reads ${mod.tier}`);
  }
  const [, letter, number] = read;
  const crafted = mods[0]?.domain === 'crafted';
  const placeless = crafted || (number === '0' && ESSENCE_NAMES.includes(mod.name));
  if (number === '0' && !placeless) {
    return refuse(`a tier that reads ${mod.tier}`);
  }
  return {
    ok: true,
    value: {
      name: mod.name,
      side: letter === 'P' || letter === 'S' ? letter : null,
      tier: placeless ? null : Number(number),
      level: mod.level,
      crafted,
      lines: mods.map((line) => ({
        statNumber: EFFECT.test(line.hash ?? '')
          ? null
          : (STAT_NUMBER.exec(line.hash ?? '')?.[1] ?? ''),
        rolls: spansOf(line).map(rollOf),
      })),
    },
  };
};

const affixHeader = (
  item: Poe1ListedItem,
  mods: readonly Poe1ModLine[],
  o: { readonly mod: Named; readonly table: ModTable },
): Result<string, string> => {
  if (!AFFIXED.includes(item.rarity ?? '')) {
    return refuse(`an affix on a ${item.rarity ?? 'rarity-less'} item`);
  }
  const affix = affixOf(mods, o.mod);
  if (!affix.ok) {
    return affix;
  }
  const side = o.table.affix(affix.value, {
    baseType: item.baseType,
    itemLevel: item.ilvl,
    influences: Object.entries(item.influences ?? {}).flatMap(([name, on]) => (on ? [name] : [])),
  });
  if (!side.ok) {
    return side;
  }
  const { name, tier } = affix.value;
  const kind = KIND_WORDS[mods[0]?.domain ?? ''] ?? '';
  const place = tier === null ? '' : ` (Tier: ${String(tier)})`;
  return { ok: true, value: `{ ${kind}${SIDE_WORDS[side.value]} Modifier "${name}"${place} }` };
};

/** The header of one explicit mod over its lines, an affix only when the PoE1 table holds it too. */
export const explicitHeader = (
  item: Poe1ListedItem,
  mods: readonly Poe1ModLine[],
  table: ModTable,
): Result<string, string> => {
  const [first] = mods;
  const mod = first?.mods?.[0];
  if (first === undefined || mod === undefined) {
    return refuse('a mod line the row gives no mod for');
  }
  const same = mods.every(({ mods: own }) => {
    const other = own?.[0];
    return (
      other !== undefined &&
      other.name === mod.name &&
      other.tier === mod.tier &&
      other.level === mod.level
    );
  });
  if (!same) {
    return refuse('a mod whose lines name two affixes');
  }
  if (mod.name !== undefined && mod.tier !== undefined) {
    const named = { name: mod.name, tier: mod.tier, level: mod.level ?? 1 };
    return affixHeader(item, mods, { mod: named, table });
  }
  if (item.rarity !== 'Unique') {
    return refuse('a mod with no name or tier');
  }
  const foulborn = first.flags?.mutated === true;
  return { ok: true, value: foulborn ? '{ Foulborn Unique Modifier }' : '{ Unique Modifier }' };
};

/**
 * The header of each implicit line. APT reads its kind from it: a corrupted item's implicits that are not the base's own
 * are its corruption's; APT reads a synthesised one off the item. An eldritch one's side and rank are not in the row: it
 * reads `Implicit`, which changes the stat's tag and no search (the corpus test).
 */
export const implicitHeader = (
  item: Poe1ListedItem,
  lines: readonly string[],
  table: ModTable,
): Result<string, string> => {
  const base = item.baseType.replace(/^Synthesised /, '');
  const marked = item.synthesised === true || item.searing === true || item.tangled === true;
  if (marked || table.ownImplicits(base, lines)) {
    return { ok: true, value: '{ Implicit Modifier }' };
  }
  return item.corrupted === true
    ? { ok: true, value: '{ Corruption Implicit Modifier }' }
    : refuse(`an implicit that is not base ${base}'s own`);
};

/** A veiled mod's header: its name picks the veiled stat, the row's tier of it is no tier of the item. */
export const veiledHeader = (mod: Poe1ModLine, line: string): Result<string, string> => {
  const name = mod.mods?.[0]?.name;
  const side = VEILED_LINE.exec(line)?.[1];
  return name === undefined || side === undefined
    ? refuse('a veiled mod with no name')
    : { ok: true, value: `{ ${side} Modifier "${name}" }` };
};
