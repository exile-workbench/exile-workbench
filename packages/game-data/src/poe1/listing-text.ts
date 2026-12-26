// S28 R4a: a PoE1 listing's plain copy as the Advanced Mod Descriptions text APT reads (Adapter): each mod's lines stand
// together at its first line's place under the header and ranges its own mod object names, and a line no mod object describes
// refuses the listing: advancedTextOf. The headers are reconstructed, not checked against an in-game Ctrl+Alt+C copy of the same item.
import type { Result } from '@exile-workbench/contracts';
import { shown, UNSCALABLE } from '../listing/listing-mods.ts';
import {
  explicitHeader,
  implicitHeader,
  rangedText,
  unscalable,
  veiledHeader,
} from './listing-mods.ts';
import {
  sectionsOf,
  textOf,
  type Poe1ListedItem,
  type Poe1ModLine,
  type Poe1Row,
} from './listing-row.ts';
import type { ModTable } from './mod-affixes.ts';

type Refusable<T> = Result<T, string>;
type Sections = readonly (readonly string[])[];

/** A mod line of the row and its text lines; the lines of one hybrid mod share `group`. */
type Listed = {
  readonly line: Poe1ModLine;
  readonly lines: readonly string[];
  readonly group: string;
  /** A `Veiled Prefix` or `Veiled Suffix` line, whose mod the row lists apart. */
  readonly veiled: boolean;
};

/**
 * A catalyst's quality line: APT scales the mods it boosts through `% Increased` headers the row does not give, so their
 * shown values would be read against unscaled ranges.
 */
const CATALYST = /^Quality \(/m;
const CLASS = 'Item Class: ';
const ELDRITCH_LINES: readonly string[] = Object.freeze([
  'Searing Exarch Item',
  'Eater of Worlds Item',
]);
/** APT's `JEWELLERY` of a mirrored copy's rolls (`apt: Parser.ts` augmentModifiers). */
const REFLECTED_CLASSES: readonly string[] = Object.freeze(['Rings', 'Amulets']);

/** A granted or supporting skill's name carries a zero-width mark in the text, as APT's matchers do; the row's line has none. */
const unmarked = (line: string): string => line.replaceAll('\u200B', '');

const refuse = (error: string): Result<never, string> => ({ ok: false, error });

/** GGG's hash entry k of a domain is its k-th line; the entry's first index is the mod's place on the item. */
const listedOf = (item: Poe1ListedItem, lines: readonly Poe1ModLine[]): Listed[] => {
  const seen = new Map<string, number>();
  return lines.map((line, n) => {
    const domain = line.domain ?? '';
    const k = seen.get(domain) ?? 0;
    seen.set(domain, k + 1);
    const place = item.hashes[domain]?.[k]?.[1]?.[0];
    return {
      line,
      lines: shown(line.description).split('\n').map(unmarked),
      group: place === undefined ? `line ${String(n)}` : `${domain} ${String(place)}`,
      veiled: false,
    };
  });
};

/** The one domain whose lines the text keeps as they are (an enchant has no header here), so its hashes need no line. */
const UNREBUILT_DOMAIN = 'enchant';

/**
 * The first domain whose `extended.hashes` and mod lines differ: entry k of a domain is its k-th line's stat, and every
 * entry has its line. Null when they agree.
 */
const disagreeingDomain = (item: Poe1ListedItem): string | null => {
  const lines = [
    ...(item.implicitMods ?? []),
    ...(item.explicitMods ?? []),
    ...(item.veiledMods ?? []),
  ].filter((line) => line.domain !== undefined);
  const byDomain = Map.groupBy(lines, (line) => line.domain ?? '');
  const domains = new Set([...Object.keys(item.hashes), ...byDomain.keys()]);
  domains.delete(UNREBUILT_DOMAIN);
  return (
    [...domains].find((domain) => {
      const hashes = item.hashes[domain] ?? [];
      const own = byDomain.get(domain) ?? [];
      return (
        hashes.length !== own.length || hashes.some(([stat], k) => own[k]?.hash !== `stat.${stat}`)
      );
    }) ?? null
  );
};

/** The veiled mods as the copy writes them: the row's `Prefix04` reads `Veiled Prefix`. */
const veiledOf = (item: Poe1ListedItem): Listed[] =>
  (item.veiledMods ?? []).map((line, n) => ({
    line,
    lines: [line.description.startsWith('Prefix') ? 'Veiled Prefix' : 'Veiled Suffix'],
    group: `veiled ${String(n)}`,
    veiled: true,
  }));

/** The section's lines as the row's mods in the text's order, null when a line or a mod is left over. */
const placed = (section: readonly string[], mods: readonly Listed[]): Listed[] | null => {
  const left = [...mods];
  const out: Listed[] = [];
  let at = 0;
  while (at < section.length) {
    const start = at;
    const found = left.findIndex((m) =>
      m.lines.every((l, i) => unmarked(section[start + i] ?? '') === l),
    );
    const [listed] = found === -1 ? [] : left.splice(found, 1);
    if (listed === undefined) {
      return null;
    }
    at += listed.lines.length;
    out.push({ ...listed, lines: section.slice(start, at) });
  }
  return left.length === 0 ? out : null;
};

/**
 * The mods of the section, each once with its lines in the text's order, as the advanced copy heads them: the plain copy
 * sorts lines by stat, so a named hybrid's lines may stand apart there, and the mod takes its first line's place.
 * An unnamed (unique) mod's lines apart keep a header each.
 */
const groupsOf = (entries: readonly Listed[]): readonly (readonly Listed[])[] => {
  const groups: Listed[][] = [];
  const named = new Map<string, Listed[]>();
  for (const entry of entries) {
    const last = groups.at(-1);
    const own = last?.[0]?.group === entry.group ? last : named.get(entry.group);
    if (own !== undefined) {
      own.push(entry);
      continue;
    }
    const group = [entry];
    groups.push(group);
    if (entry.line.mods?.[0]?.name !== undefined) {
      named.set(entry.group, group);
    }
  }
  return groups;
};

type Writer = {
  readonly outside: boolean;
  /** Whether the copy marks this line `Unscalable Value`. */
  readonly marked: (line: Poe1ModLine, text: string) => boolean;
  readonly header: (group: readonly Listed[]) => Refusable<string>;
};

const markedText = (entry: Listed, writer: Writer): Refusable<string> => {
  const text = entry.lines.join('\n');
  const ranged = rangedText(entry.line, text, writer);
  return ranged.ok && writer.marked(entry.line, text)
    ? { ok: true, value: `${ranged.value}${UNSCALABLE}` }
    : ranged;
};

/** One text line's body; a description over two lines stays over two. */
const bodyOf = (entry: Listed, writer: Writer): Refusable<string> =>
  (entry.line.mods?.length ?? 0) > 1
    ? refuse('a line summed from two mods')
    : markedText(entry, writer);

/** One mod's header and lines. The bodies first, so a summed line is refused by that name and not by its table row. */
const groupLines = (group: readonly Listed[], writer: Writer): Refusable<readonly string[]> => {
  const out: string[] = [];
  for (const entry of group) {
    const body = bodyOf(entry, writer);
    if (!body.ok) {
      return body;
    }
    out.push(...body.value.split('\n'));
  }
  const header = writer.header(group);
  return header.ok ? { ok: true, value: [header.value, ...out] } : header;
};

const annotated = (entries: readonly Listed[], writer: Writer): Refusable<readonly string[]> => {
  const out: string[] = [];
  for (const group of groupsOf(entries)) {
    const lines = groupLines(group, writer);
    if (!lines.ok) {
      return lines;
    }
    out.push(...lines.value);
  }
  return { ok: true, value: out };
};

/** The section's mod lines: APT pops the two eldritch lines off its end too (`apt: Parser.ts` parseEldritchItem). */
const modPart = (section: readonly string[]): readonly string[] => {
  const end = section.findLastIndex((line) => !ELDRITCH_LINES.includes(line));
  return section.slice(0, end + 1);
};

/** The first section from `from` whose lines are exactly the given mods. */
const findSection = (
  sections: Sections,
  mods: readonly Listed[],
  from: number,
): { readonly at: number; readonly entries: readonly Listed[] } | null => {
  for (const [at, section] of sections.entries()) {
    const part = modPart(section);
    const entries = at < from || part.length === 0 ? null : placed(part, mods);
    if (entries !== null) {
      return { at, entries };
    }
  }
  return null;
};

/** Whether the row flags the line as a vestigial implicit (PoB1 reads the same flag, `Classes/ImportTab.lua`). */
const isVestigial = ({ line }: Listed): boolean => line.flags?.vestigial === true;

type Step = { readonly name: string; readonly mods: readonly Listed[]; readonly writer: Writer };

const stepsOf = (
  item: Poe1ListedItem,
  table: ModTable,
  { outside, marked }: Pick<Writer, 'outside' | 'marked'>,
): readonly Step[] => {
  const explicits = item.explicitMods ?? [];
  const implicits = listedOf(item, item.implicitMods ?? []);
  const implicitLines = implicits.flatMap((entry) => (isVestigial(entry) ? [] : entry.lines));
  // A gem's and a beast's lines carry no header in either copy mode; their rows give them no domain.
  const headed = explicits.some((line) => line.domain !== undefined) ? explicits : [];
  return [
    {
      name: 'implicit',
      mods: implicits,
      writer: {
        outside,
        marked: () => false,
        header: (group) =>
          group.some(isVestigial)
            ? { ok: true, value: '{ Vestigial Implicit Modifier }' }
            : implicitHeader(item, implicitLines, table),
      },
    },
    {
      name: 'explicit',
      mods: [...listedOf(item, headed), ...veiledOf(item)],
      writer: {
        outside,
        marked,
        header: (group) => {
          const [first] = group;
          return first?.veiled === true
            ? veiledHeader(first.line, first.lines[0] ?? '')
            : explicitHeader(
                item,
                group.map((entry) => entry.line),
                table,
              );
        },
      },
    },
  ];
};

/**
 * A value outside its range is kept only where APT reads one itself (`apt: Parser.ts` augmentModifiers): a corrupted
 * unique, a mirrored rare ring or amulet.
 */
const keepsOutside = (item: Poe1ListedItem, itemClass: string): boolean =>
  item.rarity === 'Unique'
    ? item.corrupted === true
    : item.duplicated === true && REFLECTED_CLASSES.includes(itemClass);

/**
 * APT reads a corrupted unique's line by whether the copy marks it `Unscalable Value`
 * (`apt: create-stat-filters.ts` hideNotVariableStat), so only there is the mark written.
 */
const isMarkRead = (item: Poe1ListedItem): boolean =>
  item.rarity === 'Unique' && item.corrupted === true;

/**
 * The row's advanced text. `unsaid` is how a corrupted unique's line is written where neither the row nor the table
 * says whether the game marks it: the caller builds both and keeps the listing only where they search the same.
 */
export const advancedTextOf = (
  row: Poe1Row,
  table: ModTable,
  unsaid: 'bare' | 'marked' = 'bare',
): Refusable<string> => {
  const { item } = row;
  const marked = (line: Poe1ModLine, text: string): boolean =>
    isMarkRead(item) && (unscalable(line, text, table) ?? unsaid === 'marked');
  if (CATALYST.test(row.plainText)) {
    return refuse('catalyst quality');
  }
  const disagreeing = disagreeingDomain(item);
  if (disagreeing !== null) {
    return refuse(`the row's ${disagreeing} hashes and mod lines disagree`);
  }
  let sections = sectionsOf(row.plainText);
  const itemClass = (sections[0]?.[0] ?? '').replace(CLASS, '');
  let from = 1;
  for (const step of stepsOf(item, table, {
    outside: keepsOutside(item, itemClass),
    marked,
  })) {
    const found = step.mods.length === 0 ? null : findSection(sections, step.mods, from);
    if (found === null) {
      if (step.mods.length > 0) {
        return refuse(`no section of exactly the ${step.name} mod lines`);
      }
      continue;
    }
    const lines = annotated(found.entries, step.writer);
    if (!lines.ok) {
      return lines;
    }
    sections = sections.map((section, at) =>
      at === found.at ? [...lines.value, ...section.slice(modPart(section).length)] : section,
    );
    from = found.at + 1;
  }
  return { ok: true, value: textOf(sections) };
};
