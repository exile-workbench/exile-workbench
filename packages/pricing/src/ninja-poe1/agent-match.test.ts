// @layer unit. quotePoe1Ninja (S34 R23): each match rule over agent-ninja-prices.json's overview (every request item and the
// spike case) and the old rule's edges (`old: Stash/StashPricer.cs` MatchGem, MatchUnique, CheapestUnique, MatchCluster, MatchMap).
import { readFixture } from '@exile-workbench/config/testing';
import {
  AgentNinjaPricesRequestSchema,
  parseJson,
  type AgentNinjaItem,
} from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { poe1NinjaIndexOf, type Poe1NinjaIndex } from './agent-index.ts';
import { quotePoe1Ninja } from './agent-match.ts';

const FixtureSchema = z.looseObject({
  overview: z.looseObject({}),
  request: AgentNinjaPricesRequestSchema,
  spike: z.looseObject({ history: z.array(z.looseObject({})) }),
});
const read = parseJson(
  readFixture('packages/contracts/fixtures/agent/agent-ninja-prices.json'),
  FixtureSchema,
  'agent-ninja-prices',
);
if (!read.ok) {
  throw new Error('agent-ninja-prices.json does not parse');
}
const fixture = read.value;

const indexOf = (body: unknown, priors: readonly unknown[] = []): Poe1NinjaIndex => {
  const index = poe1NinjaIndexOf(
    JSON.stringify(body),
    priors.map((p) => JSON.stringify(p)),
  );
  if (index === null) {
    throw new Error('the overview does not read');
  }
  return index;
};

/** The fixture's own item under its key: the request is what the old PoB client sends. */
const asked = (key: string): AgentNinjaItem => {
  const item = fixture.request.items.find((i) => i.key === key);
  if (item === undefined) {
    throw new Error(`no fixture item ${key}`);
  }
  return item;
};

const brief = (index: Poe1NinjaIndex, item: AgentNinjaItem) => {
  const q = quotePoe1Ninja(index, item);
  return [
    q.match,
    q.line?.variant ?? null,
    q.line?.chaos ?? null,
    q.candidates.map((c) => c.variant),
  ];
};

describe('quotePoe1Ninja over the fixture overview', () => {
  const index = indexOf(fixture.overview);
  it.each([
    ['Weapon', ['exact', 'Despot Axe, 6L', 35748, []]],
    ['Ring 2', ['exact', 'Relic', 5000, []]],
    ['gem 7', ['exact', '21/20c', 2000, []]],
    ['gem 3', ['nearest-lower', '20/20', 40, []]],
    ['Jewel 7960', ['exact', '8 passives, 84', 20, []]],
    [
      'Belt',
      [
        'variant-guessed',
        '4 Flasks, Heavy Belt',
        80904,
        ['2 Flasks, Heavy Belt', '3 Flasks, Heavy Belt', '5 Flasks, Heavy Belt'],
      ],
    ],
    ['Jewel 26725', ['none', null, null, []]],
    [
      'Offhand',
      [
        'variant-guessed',
        'No Requirements, Elegant Round Shield',
        2975,
        ['Gem Level, Elegant Round Shield'],
      ],
    ],
    [
      'Boots',
      [
        'variant-guessed',
        'Endurance, Riveted Boots',
        725.6,
        ['Frenzy, Riveted Boots', 'Power, Riveted Boots', 'Riveted Boots'],
      ],
    ],
    ['Amulet', ['name-only', 'Chaos Resist, Onyx Amulet', 15, ['Onyx Amulet']]],
    [
      'Amulet 2',
      ['name-only', 'Fire, Onyx Amulet', 8, ['Lightning, Onyx Amulet', 'Chaos, Onyx Amulet']],
    ],
  ])('fixture item %s', (key, want) => {
    expect(brief(index, asked(key))).toEqual(want);
  });

  it('fixture spike: the guarded cheapest line answers approx at the dearest prior, the ambiguity in candidates', () => {
    const spiked = indexOf(fixture.overview, fixture.spike.history);
    const belt = {
      key: 'Belt',
      kind: 'unique',
      name: 'Mageblood',
      baseType: 'Heavy Belt',
    } as const;
    expect(brief(spiked, belt)).toEqual([
      'approx',
      '4 Flasks, Heavy Belt',
      104,
      ['2 Flasks, Heavy Belt', '3 Flasks, Heavy Belt', '5 Flasks, Heavy Belt'],
    ]);
    // A guarded line is never guessed: the text names it, the answer stays approx.
    expect(brief(spiked, { ...belt, text: 'Leftmost 4 Magic Utility Flasks' })[0]).toBe('approx');
  });
});

describe('quotePoe1Ninja: the old rules edges', () => {
  const blocks = (
    ...overviews: { type: string; lines: { name: string; variant?: string; chaos: number }[] }[]
  ) => indexOf({ itemOverviews: overviews });
  const gems = blocks({
    type: 'SkillGem',
    lines: [
      { name: 'Empower Support', variant: '3', chaos: 700 },
      { name: 'Empower Support', variant: '4', chaos: 9000 },
      { name: 'Empower Support', variant: '3/20', chaos: 800 },
      { name: 'Empower Support', variant: '4c', chaos: 5000 },
    ],
  });
  const gem = (o: Partial<AgentNinjaItem>): AgentNinjaItem => ({
    key: 'g',
    kind: 'gem',
    name: 'Empower Support',
    ...o,
  });

  it.each([
    [
      'nearest-lower takes the higher level first',
      gem({ level: 4, quality: 10 }),
      ['nearest-lower', '4', 9000, []],
    ],
    [
      'nearest-lower takes the higher quality at one level',
      gem({ level: 3, quality: 23 }),
      ['nearest-lower', '3/20', 800, []],
    ],
    [
      'corruption is never approximated',
      gem({ level: 5, corrupted: true }),
      ['nearest-lower', '4c', 5000, []],
    ],
    ['nothing at or below both axes is none', gem({ level: 2 }), ['none', null, null, []]],
    ['no level reads as level 0', gem({}), ['none', null, null, []]],
  ])('gem: %s', (_why, item, want) => {
    expect(brief(gems, item)).toEqual(want);
  });

  const uniques = blocks(
    {
      type: 'UniqueArmour',
      lines: [
        { name: 'Tabula Rasa', variant: 'Simple Robe', chaos: 10 },
        { name: 'Tabula Rasa', variant: 'Simple Robe, 6L', chaos: 20 },
      ],
    },
    { type: 'UniqueWeapon', lines: [{ name: 'Kingmaker', variant: 'Despot Axe', chaos: 100 }] },
    {
      type: 'UniqueRelic',
      lines: [
        { name: 'Kingmaker', variant: 'Relic', chaos: 9000 },
        { name: 'The Original Scripture', variant: 'Relic', chaos: 281408 },
      ],
    },
    { type: 'UniqueMap', lines: [{ name: 'Maelström of Chaos', chaos: 3 }] },
  );
  const unique = (o: Partial<AgentNinjaItem>): AgentNinjaItem => ({
    key: 'u',
    kind: 'unique',
    ...o,
  });

  it.each([
    [
      'a 5L with no 5L line prices off the unlinked line',
      unique({ name: 'Kingmaker', baseType: 'Despot Axe', links: 5 }),
      ['exact', 'Despot Axe', 100, []],
    ],
    [
      'under five links wants the line with no link token',
      unique({ name: 'Tabula Rasa', baseType: 'Simple Robe', links: 4 }),
      ['exact', 'Simple Robe', 10, []],
    ],
    [
      'a relic reads its own block, counted once',
      {
        key: 'r',
        kind: 'relic',
        name: 'The Original Scripture',
        baseType: 'Coral Amulet',
      } as const,
      ['exact', 'Relic', 281408, []],
    ],
    // The old rule as it stands: the relic block is read first, but the base filter then prefers the ordinary line naming the base.
    [
      'a relic whose base an ordinary line names prices off that line',
      { key: 'r', kind: 'relic', name: 'Kingmaker', baseType: 'Despot Axe' } as const,
      ['exact', 'Despot Axe', 100, []],
    ],
    [
      'a relic with an ordinary twin and no base match is name-only',
      { key: 'r', kind: 'relic', name: 'Kingmaker', baseType: 'Siege Axe' } as const,
      ['name-only', 'Despot Axe', 100, ['Relic']],
    ],
    [
      'a unique of a map base prices off UniqueMap',
      unique({ name: 'Maelström of Chaos', baseType: 'Atoll Map' }),
      ['exact', '', 3, []],
    ],
    [
      'an unknown name is none',
      unique({ name: 'The Red Dream', baseType: 'Crimson Jewel' }),
      ['none', null, null, []],
    ],
  ])('unique: %s', (_why, item, want) => {
    expect(brief(uniques, item)).toEqual(want);
  });

  const clusters = blocks({
    type: 'ClusterJewel',
    lines: [
      { name: '12% increased Fire Damage', variant: '8 passives, 75', chaos: 19 },
      { name: '12% increased Fire Damage', variant: '8 passives, 1', chaos: 2 },
    ],
  });
  const cluster = (o: Partial<AgentNinjaItem>): AgentNinjaItem => ({
    key: 'c',
    kind: 'cluster',
    baseType: 'Large Cluster Jewel',
    passives: 8,
    enchant: '12% increased Fire Damage',
    ...o,
  });

  it.each([
    [
      'item level 80 is in the 75 bucket, exact',
      cluster({ itemLevel: 80 }),
      ['exact', '8 passives, 75', 19, []],
    ],
    ['no item level is the lowest bucket', cluster({}), ['exact', '8 passives, 1', 2, []]],
    [
      'a bucket the overview does not price is none',
      cluster({ itemLevel: 84 }),
      ['none', null, null, []],
    ],
    [
      'no enchant is none',
      { key: 'c', kind: 'cluster', baseType: 'Large Cluster Jewel', passives: 8 } as const,
      ['none', null, null, []],
    ],
    [
      'a base that is no cluster jewel is none',
      cluster({ baseType: 'Crimson Jewel', itemLevel: 80 }),
      ['none', null, null, []],
    ],
  ])('cluster: %s', (_why, item, want) => {
    expect(brief(clusters, item)).toEqual(want);
  });
});
