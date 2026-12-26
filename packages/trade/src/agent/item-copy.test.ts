// @layer unit. The item copy writer. The filters door's copies stay byte for byte what they were before the
// writer left the door; then the writer's own copy, and what it refuses. The round trip through the game parsers is the
// daemon's `item-copy.module.test.ts`: trade cannot import game-data.
import { createHash } from 'node:crypto';
import { readFixture } from '@exile-workbench/config/testing';
import {
  AgentItemFiltersRequestSchema,
  parseJson,
  type AgentItemFiltersRequest,
} from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { itemCopyOf, type CopyItem } from './item-copy.ts';
import { readAgentItemFilters, type AgentItemSearch } from './item-filters/index.ts';

const AskSchema = z.looseObject({ request: z.json().optional() });
const FixtureSchema = z.looseObject({
  cases: z.record(z.string(), AskSchema),
  emptyStats: AskSchema.optional(),
  errors: z.record(z.string(), AskSchema),
});

/** Every recorded ask of a door fixture that the wire schema lets through, by name. */
const recordedAsks = (file: string) => {
  const read = parseJson(
    readFixture(`packages/contracts/fixtures/agent/${file}`),
    FixtureSchema,
    file,
  );
  if (!read.ok) {
    throw new Error(`${file} does not parse`);
  }
  const { cases, emptyStats, errors } = read.value;
  const asks = { ...cases, ...(emptyStats === undefined ? {} : { emptyStats }), ...errors };
  return Object.entries(asks).flatMap(([name, { request }]) => {
    const ask = AgentItemFiltersRequestSchema.safeParse(request);
    return ask.success ? [{ name, request: ask.data }] : [];
  });
};

/** The copies the door writes for an ask: the whole one, then the one without the line its first read refuses. */
const copiesOf = async (request: AgentItemFiltersRequest): Promise<string[]> => {
  const copies: string[] = [];
  const refused = Object.values(request.mods).flat(2)[0] ?? '';
  const search: AgentItemSearch = (text) => {
    copies.push(text);
    return copies.length === 1
      ? {
          ok: false,
          error: { reason: 'unmapped-lines', error: `unmapped lines: explicit line: ${refused}` },
        }
      : { ok: true, value: { stats: [], rows: [] } };
  };
  await readAgentItemFilters({ poe1: search, poe2: search }, request, new AbortController().signal);
  return copies;
};

const CORRUPTED = '\n--------\nCorrupted';

/** How many copies, and a digest of their bytes: those recorded before the door wrote `corrupted` hold no such section. */
const digestOf = (copies: readonly string[]): string => {
  const recorded = copies.map((copy) => copy.replace(CORRUPTED, ''));
  const sha = createHash('sha256').update(JSON.stringify(recorded), 'utf8').digest('hex');
  return `${String(copies.length)} ${sha.slice(0, 16)}`;
};

describe("the filters door's copies", () => {
  it.each([
    {
      file: 'agent-item-filters.json',
      before: {
        advancedOnlyLine: '1 28c5daf7d76e5e3c',
        badCategory: '1 ca5b134d1a3c1428',
        clusterJewel: '2 f74599a037b3a03e',
        emptyStats: '2 88ec5b3d1c4da843',
        mustLines: '2 728b77d22b057610',
        rareWithUnmapped: '2 d073ea19ffbe8a95',
        shadowedKey: '1 d61f1778278ae1db',
        timeless: '2 63909f6acb27da63',
        twoModsOneStat: '2 684e2ae469f2b00d',
        variantUnique: '2 044a74ef4ef0057e',
      },
    },
    {
      file: 'agent-item-filters-poe2.json',
      before: {
        amuletRare: '2 d0d0ae7cf537ed83',
        badCategory: '1 9925ba5d8498044f',
        bodyArmourRunes: '2 715ccfb005b7b224',
        crossbowEveryKind: '2 c191a6459b8f86ce',
        desecratedBeforeExplicit: '2 d5dc5ba665074dad',
        fracturedPlusExplicit: '2 87519c2db26352e0',
        jewelRare: '2 56784d3ebd093b02',
        mustLines: '2 0c79d59840cdcffc',
        poe2NotServed: '1 7dde7e1373b68c41',
        rareWithUnmapped: '2 2e992fbe282b5f9e',
        uniqueBelt: '2 0962ef8a53d5be3c',
      },
    },
  ])(
    '$file: every recorded ask writes the bytes it wrote before the move (90daf82a)',
    async ({ file, before }) => {
      const written: [string, string][] = [];
      for (const { name, request } of recordedAsks(file)) {
        written.push([name, digestOf(await copiesOf(request))]);
      }
      expect(Object.fromEntries(written)).toEqual(before);
    },
  );

  it.each(['poe1', 'poe2'] as const)(
    '%s: an ask that says corrupted is a corrupted copy',
    async (game) => {
      const ask = {
        ...{ game, purpose: 'price_build', rarity: 'unique', name: 'A', baseType: 'B' },
        mods: { explicit: [['a', 'b']] },
      } as const satisfies AgentItemFiltersRequest;
      const plain = await copiesOf(ask);
      expect(await copiesOf({ ...ask, corrupted: true })).toEqual(
        plain.map((copy) => `${copy}${CORRUPTED}`),
      );
      expect(await copiesOf({ ...ask, corrupted: false })).toEqual(plain);
    },
  );
});

const boots = {
  game: 'poe1',
  rarity: 'rare',
  itemClass: 'Boots',
  name: 'Dread Stride',
  baseType: 'Two-Toned Boots',
  mods: { explicit: [['+93 to maximum Life']] },
} as const satisfies CopyItem;

const wand = {
  game: 'poe2',
  rarity: 'magic',
  itemClass: 'Wand',
  name: 'Acrid Wand of Ire',
  baseType: 'Acrid Wand',
  mods: { explicit: [['29% increased Spell Damage']] },
} as const satisfies CopyItem;

describe('itemCopyOf', () => {
  it('writes a PoE1 item as the game does: properties, linked sockets, level, mods without a tier, states', () => {
    const copy = itemCopyOf({
      ...boots,
      quality: 20,
      properties: ['Armour: 154 (augmented)'],
      sockets: [
        { colour: 'R', group: 0 },
        { colour: 'B', group: 0 },
        { colour: 'W', group: 1 },
      ],
      itemLevel: 84,
      mods: {
        ...boots.mods,
        implicit: [['+12% to Fire and Cold Resistances']],
        crafted: [['Veiled Suffix']],
        fractured: [['+45% to Fire Resistance']],
      },
      states: ['synthesised', 'elder', 'shaper', 'corrupted'],
    });
    expect(copy).toEqual({
      ok: true,
      value: [
        'Item Class: Boots\nRarity: Rare\nDread Stride\nSynthesised Two-Toned Boots',
        'Quality: +20% (augmented)\nArmour: 154 (augmented)',
        'Sockets: R-B W ',
        'Item Level: 84',
        '{ Implicit Modifier }\n+12% to Fire and Cold Resistances (implicit)',
        [
          '{ Fractured Prefix Modifier }\n+45% to Fire Resistance',
          '{ Prefix Modifier }\n+93 to maximum Life',
          '{ Master Crafted Prefix Modifier "of the Veil" }\nVeiled Suffix',
        ].join('\n'),
        'Corrupted',
        'Shaper Item\nElder Item',
        'Synthesised Item',
        'Fractured Item',
      ].join('\n--------\n'),
    });
  });

  it('writes a PoE2 item as the game does: one name line of a magic item, rune sockets, rune and enchant lines', () => {
    const copy = itemCopyOf({
      ...wand,
      quality: 12,
      sockets: 2,
      mods: {
        ...wand.mods,
        enchant: [['Allocates Cooked']],
        rune: [['Gain 8% of Damage as Extra Fire Damage']],
        implicit: [['Grants Skill: Level 18 Chaos Bolt']],
      },
      states: ['sanctified'],
    });
    expect(copy).toEqual({
      ok: true,
      value: [
        'Item Class: Wands\nRarity: Magic\nAcrid Wand of Ire',
        'Quality: +12% (augmented)',
        'Sockets: S S ',
        'Allocates Cooked (enchant)',
        'Gain 8% of Damage as Extra Fire Damage (rune)',
        'Grants Skill: Level 18 Chaos Bolt',
        '{ Prefix Modifier }\n29% increased Spell Damage',
        'Sanctified',
      ].join('\n--------\n'),
    });
  });

  it.each([
    { itemClass: 'Body Armour', word: 'Body Armours' },
    { itemClass: 'Focus', word: 'Foci' },
    { itemClass: 'Quarterstaff', word: 'Quarterstaves' },
    { itemClass: 'Tower Shield', word: 'Shields' },
  ])('names the class $itemClass as $word', ({ itemClass, word }) => {
    const copy = itemCopyOf({ ...wand, itemClass });
    expect(copy.ok && copy.value.split('\n')[0]).toBe(`Item Class: ${word}`);
  });

  it.each<{ item: CopyItem; error: string }>([
    {
      item: { ...boots, mods: { rune: [['+6 to Strength']] } },
      error: 'poe1 has no rune line: +6 to Strength',
    },
    { item: { ...boots, mods: { explicit: [[]] } }, error: 'no explicit line of a copy: ""' },
    {
      item: { ...boots, mods: { explicit: [['a\nb']] } },
      error: 'no explicit line of a copy: "a\\nb"',
    },
    {
      item: { ...boots, mods: { explicit: [['+5 to x', '--------']] } },
      error: 'no explicit line of a copy: "--------"',
    },
    {
      item: { ...boots, mods: { explicit: [['{crafted}+5 to x']] } },
      error: 'no explicit line of a copy: "{crafted}+5 to x"',
    },
    {
      item: { ...boots, mods: { explicit: [['+5 to x (enchant)']] } },
      error: 'no explicit line of a copy: "+5 to x (enchant)"',
    },
    { item: { ...boots, baseType: ' ' }, error: 'no nameplate line: " "' },
    {
      item: { ...wand, name: 'Doom Loop' },
      error: 'the name Doom Loop does not hold its base Acrid Wand',
    },
    {
      item: { game: 'poe2', rarity: 'unique', itemClass: 'Wand', baseType: 'Acrid Wand', mods: {} },
      error: 'a unique Acrid Wand with no name',
    },
    {
      item: { ...boots, properties: ['Quality: +20%'] },
      error: 'no property line: "Quality: +20%"',
    },
    {
      item: { ...wand, itemClass: 'Ring', quality: 20 },
      error:
        'the quality of a Ring names the modifiers it raises: 20% has to come as a property line',
    },
    { item: { ...boots, sockets: 3 }, error: 'no poe1 sockets: 3' },
    { item: { ...boots, sockets: [{ colour: 'S', group: 0 }] }, error: 'no poe1 socket: "S"' },
    { item: { ...wand, sockets: [{ colour: 'R', group: 0 }] }, error: 'no poe2 socket: "R"' },
    {
      item: { ...boots, itemLevel: Number.NaN },
      error: 'no item level or quality: NaN, undefined',
    },
    { item: { ...wand, states: ['corrupted', 'split'] }, error: 'poe2 has no state split' },
  ])('refuses what it cannot place: $error', ({ item, error }) => {
    expect(itemCopyOf(item)).toEqual({ ok: false, error });
  });
});
