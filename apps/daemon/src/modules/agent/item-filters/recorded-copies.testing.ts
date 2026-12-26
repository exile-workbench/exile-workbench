// S42 R34: every item copy the repo records of both games, and each as the CopyItem its writer takes: recordedCopies,
// copyItemOf. Read by the writer's round-trip test.
import { readFixture } from '@exile-workbench/config/testing';
import { parseJson, type AgentItemKind, type Game, type Result } from '@exile-workbench/contracts';
import type { CopyItem, CopyState } from '@exile-workbench/trade';
import { z } from 'zod';

const FIXTURES = 'packages/game-data/test/fixtures';

type Recorded = { readonly game: Game; readonly name: string; readonly text: string };

const jsonOf = <T>(path: string, schema: z.ZodType<T>): T => {
  const read = parseJson(readFixture(path), schema, path);
  if (!read.ok) {
    throw new Error(`${path} does not parse`);
  }
  return read.value;
};

const namesIn = (path: string, pattern: RegExp): string[] => [
  ...new Set([...readFixture(path).matchAll(pattern)].map(([, name = '']) => name)),
];

const filesOf = (game: Game, names: readonly string[]): Recorded[] =>
  names.map((name) => ({ game, name, text: readFixture(`${FIXTURES}/${game}/${name}`) }));

/** Every item copy under game-data's fixtures, by the folders' own lists. */
export const recordedCopies = (): Recorded[] => {
  const refusals = jsonOf(
    `${FIXTURES}/poe2/refusals/expected.json`,
    z.record(z.string(), z.unknown()),
  );
  const { cases } = jsonOf(
    `${FIXTURES}/poe1/rung0.json`,
    z.looseObject({ cases: z.array(z.looseObject({ name: z.string(), text: z.string() })) }),
  );
  return [
    ...filesOf('poe2', [
      ...namesIn(`${FIXTURES}/poe2/SOURCE.md`, /^\| `((?:items|tfx)\/[^`]+\.txt)`/gmu),
      ...Object.keys(refusals).map((name) => `refusals/${name}`),
    ]),
    ...filesOf(
      'poe1',
      namesIn(`${FIXTURES}/poe1/items/PROVENANCE.md`, /`(\d\d-[^`]+\.txt)`/gu).map(
        (name) => `items/${name}`,
      ),
    ),
    ...cases.map(({ name, text }) => ({ game: 'poe1' as const, name: `rung0.json ${name}`, text })),
  ];
};

const RARITIES = [
  ['Rarity: Normal', 'normal'],
  ['Rarity: Magic', 'magic'],
  ['Rarity: Rare', 'rare'],
  ['Rarity: Unique', 'unique'],
] as const;

const SINGULAR: Readonly<Record<string, string>> = {
  Boots: 'Boots',
  Foci: 'Focus',
  Gloves: 'Gloves',
  Quarterstaves: 'Quarterstaff',
  Staves: 'Staff',
  Tablet: 'Tablet',
  Warstaves: 'Warstaff',
} as const;

const STATE_LINES: Readonly<Record<string, CopyState>> = {
  Corrupted: 'corrupted',
  Mirrored: 'mirrored',
  'Synthesised Item': 'synthesised',
  'Shaper Item': 'shaper',
  'Elder Item': 'elder',
  'Crusader Item': 'crusader',
  'Hunter Item': 'hunter',
} as const;

const KIND_OF_HEADER = [
  [/^\{ [^"(]*Implicit Modifier/u, 'implicit'],
  [/^\{ Fractured /u, 'fractured'],
  [/^\{ Desecrated /u, 'desecrated'],
  [/^\{ (?:Master )?Crafted /u, 'crafted'],
  [/^\{ /u, 'explicit'],
] as const satisfies readonly (readonly [RegExp, AgentItemKind])[];

const ENDING = / \((implicit|enchant|rune|crafted|fractured|desecrated)\)$/u;
const KindSchema = z.enum(['implicit', 'enchant', 'rune', 'crafted', 'fractured', 'desecrated']);

const SKILL = 'Grants Skill: ';
const CANNOT_USE =
  /^(Item .*\r?\nRarity: .*\r?\n)You cannot use this item\. Its stats will be ignored\r?\n-{8}\r?\n/u;
const OTHER_SECTION = /^(?:Requires|Requirements|Sockets|Item Level)\b/u;
/** The copies of no CopyItem: an item whose mods are not known, and a monster. */
const NOT_HELD = [
  [/^Unidentified/mu, 'unidentified'],
  [/^Genus: /mu, 'captured beast'],
] as const;

type Section = readonly string[];
type ReadMod = { readonly kind: AgentItemKind; readonly lines: readonly string[] };

const kindOfHeader = (line: string): AgentItemKind | undefined =>
  KIND_OF_HEADER.find(([pattern]) => pattern.test(line))?.[1];

/** The lines as one mod: of its first line's ending when it has one, else of its header, else a bare skill. */
const modOf = (lines: Section, header: string): ReadMod => {
  const ending = ENDING.exec(lines[0] ?? '')?.[1];
  return {
    kind: ending === undefined ? (kindOfHeader(header) ?? 'implicit') : KindSchema.parse(ending),
    lines: lines.map((line) => line.replace(ENDING, '')),
  };
};

const isModSection = (section: Section): boolean =>
  section.some((l) => l.startsWith('{ ') || l.startsWith(SKILL) || ENDING.test(l));

/** A modifier section's mods: each header's lines, or each bare line. `(...)` lines are the game's help. */
const modsOf = (section: Section): ReadMod[] => {
  const lines = section.filter((l) => !l.startsWith('(') && !l.endsWith(' Item'));
  const headers = lines.flatMap((l, i) => (l.startsWith('{') ? [i] : []));
  return headers.length === 0
    ? lines.map((line) => modOf([line], ''))
    : headers
        .map((at, n) => modOf(lines.slice(at + 1, headers[n + 1] ?? lines.length), lines[at] ?? ''))
        .filter((mod) => mod.lines.length > 0);
};

const socketsOf = (game: Game, line: string): NonNullable<CopyItem['sockets']> =>
  game === 'poe2'
    ? line.split('S').length - 1
    : line
        .trim()
        .split(' ')
        .flatMap((linked, group) => linked.split('-').map((colour) => ({ colour, group })));

/** The property section's lines beside the quality; it is the first one after the nameplate. */
const propertiesOf = (section: Section): string[] =>
  !OTHER_SECTION.test(section[0] ?? '') &&
  !isModSection(section) &&
  section.some((l) => l.includes(': '))
    ? section.filter((l) => !l.startsWith('Quality: '))
    : [];

const sectionsOf = (text: string): Section[] =>
  text
    .trimEnd()
    .replace(CANNOT_USE, '$1')
    .split(/\r?\n--------\r?\n/u)
    .map((section) => section.split(/\r?\n/u).filter((l) => l !== ''));

/** What the copy's own lines say beside its mods; a line the copy lacks leaves its member out. */
const factsOf = (game: Game, lines: Section): Partial<CopyItem> => {
  const after = (start: string): string | undefined =>
    lines.find((l) => l.startsWith(start))?.slice(start.length);
  const level = after('Item Level: ');
  const quality = after('Quality: +');
  const sockets = after('Sockets: ');
  return {
    states: lines.flatMap((l) => STATE_LINES[l] ?? []),
    ...(level === undefined ? {} : { itemLevel: Number(level) }),
    ...(quality === undefined ? {} : { quality: Number.parseInt(quality, 10) }),
    ...(sockets === undefined ? {} : { sockets: socketsOf(game, sockets) }),
  };
};

/** The recorded copy as a CopyItem, or what of it the type has no place for. */
export const copyItemOf = ({ game, text }: Recorded): Result<CopyItem, string> => {
  const [plate = [], ...sections] = sectionsOf(text);
  const [classLine = '', rarityLine = '', ...names] = plate;
  const rarity = RARITIES.find(([line]) => line === rarityLine)?.[1];
  const notHeld = NOT_HELD.find(([pattern]) => pattern.test(text))?.[1];
  if (rarity === undefined || notHeld !== undefined) {
    return { ok: false, error: notHeld ?? rarityLine };
  }
  const word = classLine.replace('Item Class: ', '');
  const mods = Map.groupBy(sections.filter(isModSection).flatMap(modsOf), (mod) => mod.kind);
  return {
    ok: true,
    value: {
      game,
      rarity,
      itemClass: SINGULAR[word] ?? word.replace(/s$/u, ''),
      baseType: names.at(-1) ?? '',
      ...(names.length === 2 ? { name: names[0] ?? '' } : {}),
      mods: Object.fromEntries([...mods].map(([kind, all]) => [kind, all.map((m) => m.lines)])),
      properties: propertiesOf(sections[0] ?? []),
      ...factsOf(game, sections.flat()),
    },
  };
};
