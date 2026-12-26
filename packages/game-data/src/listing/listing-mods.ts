// S12b R26: a trade2 row's modifiers as the advanced copy writes them, each mod under its `{ ... }` header with its roll
// ranges: shown, enchantLines, runeLines, implicitLines, explicitLines.
import type { Result } from '@exile-workbench/contracts';
import type { Trade2ListingRow } from './trade2-item.ts';

type Item = Trade2ListingRow['item'];
type ModLine = NonNullable<Item['explicitMods']>[number];
type Mod = NonNullable<ModLine['mods']>[number];
type Range = Mod['magnitudes'][number];
type Lines = Result<readonly string[], string>;

const NUMBER = /\d+(?:\.\d+)?/g;
// A tier's letter, its affix and its place in an advanced copy: prefixes, then suffixes, then the rest.
const AFFIXES = [
  ['P', 'Prefix', 0],
  ['S', 'Suffix', 1],
] as const;
const OTHER_RANK = 2;
/** The mark an advanced copy puts behind a line whose value does not scale, in both games. */
export const UNSCALABLE = ' — Unscalable Value';
// The word a domain puts before `Prefix Modifier`; every other domain puts none.
const KIND_WORDS: Readonly<Partial<Record<ModLine['domain'], string>>> = {
  crafted: 'Crafted ',
  desecrated: 'Desecrated ',
  fractured: 'Fractured ',
} as const;

/** GGG's `[ref|shown]` markup as the shown text, `[word]` as the word. */
export const shown = (text: string): string =>
  text
    .split('[')
    .map((part, i) => {
      const end = part.indexOf(']');
      return i === 0 || end < 0
        ? part
        : (part.slice(0, end).split('|').at(-1) ?? '') + part.slice(end + 1);
    })
    .join('');

// The row has a blank before a break inside a description, the copy none (`test/fixtures/poe2/refusals/1383.txt`).
const textOfLine = (line: Pick<ModLine, 'description'>): string =>
  shown(line.description)
    .split('\n')
    .map((part) => part.trimEnd())
    .join('\n');

const size = (value: string): number => Math.abs(Number(value));
const lowOf = ({ min, max }: Range): number => Math.min(size(min), size(max));
const highOf = ({ min, max }: Range): number => Math.max(size(min), size(max));
const unsigned = (value: string): string => value.replace('-', '');

/**
 * The range as the copy writes it. `before` stands left of the number: a negated wording (`48% slower`, sent as -50 to
 * -30) has no sign there and none in its range.
 */
const shownRange = ({ min, max }: Range, before: string | undefined): string =>
  before !== '-' && Number(min) <= 0 && Number(max) <= 0
    ? `${unsigned(min)}-${unsigned(max)}`
    : `${min}-${max}`;

/**
 * The text with each rolled number followed by its range, a fixed one by none. As many ranges as numbers pair in order;
 * else a range takes the next number it holds (`46% chance to fire 2 additional Projectiles` has one range).
 */
const ranged = (text: string, { magnitudes }: Mod): string => {
  const paired = (text.match(NUMBER) ?? []).length === magnitudes.length;
  let index = 0;
  return text.replace(NUMBER, (number, at: number) => {
    const range = magnitudes[index];
    if (range === undefined) {
      return number;
    }
    const value = Number(number);
    if (!paired && (value < lowOf(range) || value > highOf(range))) {
      return number;
    }
    index += 1;
    return range.min === range.max ? number : `${number}(${shownRange(range, text[at - 1])})`;
  });
};

/** A line with no number whose every magnitude is 1 carries the copy's mark, which the row does not send; the search is the same without it. */
const isUnscalable = (text: string, { magnitudes }: Mod): boolean =>
  magnitudes.length > 0 &&
  !/\d/.test(text) &&
  magnitudes.every((m) => m.min === '1' && m.max === '1');

const bodyOf = (text: string, mod: Mod): string =>
  ranged(text, mod) + (isUnscalable(text, mod) ? UNSCALABLE : '');

/** One number of a summed line shared between its mods: each its range's low end, the rest filled up in order. */
const sharesOf = (total: string, ranges: readonly Range[]): string[] => {
  const decimals = total.split('.')[1]?.length ?? 0;
  let rest = Number(total) - ranges.reduce((sum, range) => sum + lowOf(range), 0);
  return ranges.map((range, n) => {
    const room = highOf(range) - lowOf(range);
    const more = n === ranges.length - 1 ? rest : Math.max(0, Math.min(rest, room));
    rest -= more;
    return (lowOf(range) + more).toFixed(decimals);
  });
};

/**
 * The line each of its mods writes. The row sums two mods of one stat into one line and the copy keeps them apart; which
 * mod rolled what is not in the row, and the search, which adds them up again, does not depend on it.
 */
const bodiesOf = (line: ModLine, mods: readonly Mod[]): Lines => {
  const text = textOfLine(line);
  if (mods.length === 1) {
    return { ok: true, value: mods.map((mod) => bodyOf(text, mod)) };
  }
  const numbers = text.match(NUMBER) ?? [];
  const shares = numbers.map((number, j) =>
    sharesOf(
      number,
      mods.flatMap((mod) => mod.magnitudes[j] ?? []),
    ),
  );
  const addUp =
    mods.every((mod) => mod.magnitudes.length === numbers.length) &&
    shares.flat().every((share) => Number(share) >= 0);
  if (!addUp) {
    return { ok: false, error: `a line summed from mods that do not add up: ${text}` };
  }
  return {
    ok: true,
    value: mods.map((mod, n) => {
      const own = shares.map((share) => share[n] ?? '');
      return ranged(
        text.replace(NUMBER, () => own.shift() ?? ''),
        mod,
      );
    }),
  };
};

const affixOf = (mod: Mod) => AFFIXES.find(([letter]) => letter === mod.tier?.slice(0, 1));

/** The `{ ... }` header EE2 reads a modifier's kind and tier from; a unique's nameless mod has no affix in the copy. */
const explicitHeader = (item: Item, line: ModLine, mod: Mod): string => {
  if (line.flags?.mutated === true) {
    return '{ Vaal Unique Modifier }';
  }
  const affix = affixOf(mod);
  if (affix === undefined || (mod.name === undefined && item.rarity === 'Unique')) {
    return '{ Unique Modifier }';
  }
  const name = mod.name === undefined ? '' : ` "${mod.name}"`;
  const tier = (mod.tier ?? '').slice(1);
  return `{ ${KIND_WORDS[line.domain] ?? ''}${affix[1]} Modifier${name} (Tier: ${tier}) }`;
};

/** The places of a line's mods on the item: `extended.hashes` entry k of a domain is its k-th line, its n-th index the line's n-th mod. */
const placesOf = (item: Item, lines: readonly ModLine[], line: ModLine): readonly number[] => {
  const k = lines.filter((other) => other.domain === line.domain).indexOf(line);
  const entry = item.extended?.hashes?.[line.domain]?.[k];
  return entry !== undefined && line.hash === `stat.${entry[0]}` ? (entry[1] ?? []) : [];
};

/** One mod as the copy writes it, sorted by its affix, then by its place on the item. */
type Written = {
  readonly header: string;
  readonly rank: number;
  readonly at: number;
  readonly lines: readonly string[];
};

/**
 * The mods in the copy's order, each once with every line it writes (a hybrid mod writes two). GGG marks a mutated line by
 * itself, so a line of the same place under another header stays apart.
 */
const modLines = (
  item: Item,
  lines: readonly ModLine[],
  headerOf: (line: ModLine, mod: Mod) => string,
): Lines => {
  const written = new Map<string, Written>();
  for (const [k, line] of lines.entries()) {
    const mods = line.mods ?? [{ magnitudes: [] }];
    const bodies = bodiesOf(line, mods);
    if (!bodies.ok) {
      return bodies;
    }
    const places = placesOf(item, lines, line);
    for (const [n, mod] of mods.entries()) {
      const place = places[n];
      const header = headerOf(line, mod);
      const where = place === undefined ? `line ${String(k)}.${String(n)}` : String(place);
      const key = `${line.domain} ${where} ${header}`;
      written.set(key, {
        header,
        rank: affixOf(mod)?.[2] ?? OTHER_RANK,
        at: place ?? k,
        lines: [...(written.get(key)?.lines ?? []), bodies.value[n] ?? ''],
      });
    }
  }
  const inOrder = [...written.values()].toSorted((a, b) =>
    a.rank === b.rank ? a.at - b.at : a.rank - b.rank,
  );
  return { ok: true, value: inOrder.flatMap((mod) => [mod.header, ...mod.lines]) };
};

export const implicitLines = (item: Item): Lines =>
  modLines(item, item.implicitMods ?? [], () => '{ Implicit Modifier }');

/** An unrevealed modifier, `Prefix02` or `Prefix Modifier "Veiled"` in the row, under the header the copy gives it. */
const veiledLines = (item: Item): readonly string[] =>
  (item.veiledMods ?? []).flatMap(({ description }) => {
    const unrevealed = `Desecrated ${description.startsWith('Prefix') ? 'Prefix' : 'Suffix'}`;
    return [`{ ${unrevealed} Modifier }`, unrevealed];
  });

export const explicitLines = (item: Item): Lines => {
  const revealed = modLines(item, item.explicitMods ?? [], (line, mod) =>
    explicitHeader(item, line, mod),
  );
  return revealed.ok ? { ok: true, value: [...revealed.value, ...veiledLines(item)] } : revealed;
};

const ended = (lines: Item['runeMods'], ending: string): readonly string[] =>
  (lines ?? []).map((line) => `${textOfLine(line)} (${ending})`);

export const enchantLines = (item: Item): readonly string[] => ended(item.enchantMods, 'enchant');

export const runeLines = (item: Item): readonly string[] => ended(item.runeMods, 'rune');
