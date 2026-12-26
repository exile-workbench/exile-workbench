// @layer module. S6 R48, AC48: every ready stash search over the recorded PoE2 item texts, every 1.0 item EE2 knows and every 1.0 waystone modifier: it lights the items it names and no other kind.
import { describe, expect, it } from 'vitest';
import { searchMatches, visibleText } from './game-search.testkit.ts';
import { ee2Items, recordedItems, type Ee2Item, type Item } from './item-corpus.testkit.ts';
import { SEARCH_BOX_LENGTH, SORTING_SEARCHES, WAYSTONE_SEARCHES } from './searches.ts';

const searches = () => [...WAYSTONE_SEARCHES, ...SORTING_SEARCHES];

type Name = ReturnType<typeof searches>[number]['name'];

/** The ids of the items the search of this name lights up. */
const lit = (name: Name, items: readonly Item[]): string[] => {
  const query = searches().find((search) => search.name === name)?.text ?? '';
  return items.filter((item) => searchMatches(query, item.text)).map((item) => item.id);
};

/** The waystone modifiers of 1.0.0.5.3 (poe2.re's data, data.poe.re, 23.12.2026) with a roll: here the deadly ones. */
const DEADLY_MODS = [
  'Players have 30(40-20)% less Recovery Rate of Life and Energy Shield',
  '-5(-10--3)% maximum Player Resistances',
  'Monster Damage Penetrates 12(6-16)% Elemental Resistances',
  'Monsters have 232(200-240)% increased Critical Hit Chance',
  // In EE2's data and not in that list: a desecrated modifier, and one of older waystones.
  'Players and their Minions deal no damage for 3 out of every 10 seconds',
  'Monsters fire 2 additional Projectiles',
] as const;
const OTHER_MODS = [
  'Monsters take 20(15-30)% reduced Extra Damage from Critical Hits',
  'Area has patches of Ignited Ground',
  'Area has patches of Chilled Ground',
  'Area has patches of Shocked Ground — Unscalable Value',
  'Players are periodically Cursed with Enfeeble — Unscalable Value',
  'Players are periodically Cursed with Elemental Weakness — Unscalable Value',
  'Players are periodically Cursed with Temporal Chains — Unscalable Value',
  'Players gain 33(35-20)% reduced Flask Charges',
  'Players have 27(30-15)% less Cooldown Recovery Rate',
  'Monsters deal 17(5-24)% of Damage as Extra Cold',
  'Monsters deal 17(5-24)% of Damage as Extra Fire',
  'Monsters deal 17(5-24)% of Damage as Extra Chaos',
  'Monsters deal 17(5-24)% of Damage as Extra Lightning',
  'Monsters have 59(50-110)% increased Stun Buildup',
  'Monsters have 30(10-50)% increased Accuracy Rating',
  'Monsters Break Armour equal to 29(15-45)% of Physical Damage dealt',
  'Monsters are Armoured',
  'Monsters are Evasive',
  'Monsters have 30(13-40)% chance to Poison on Hit',
  'Monsters have 18(5-25)% chance to inflict Bleeding on Hit',
  '+31(20-40)% Monster Elemental Resistances',
  'Monsters have 10(10-15)% increased Attack, Cast and Movement Speed',
  'Monsters have 69(30-79)% increased Stun Threshold',
  'Monsters have 71(30-79)% increased Ailment Threshold',
  '20(5-24)% increased Monster Damage',
  'Monsters gain 20(12-25)% of maximum Life as Extra maximum Energy Shield',
  'Monster have 70(60-130)% increased Elemental Ailment Application',
  '20(10-30)% more Monster Life',
  '40(50-20)% less effect of Curses on Monsters',
] as const;

const waystone = (line: string): string =>
  `Item Class: Waystones\nRarity: Rare\nTranquil Progression\nWaystone (Tier 15)\n${line}`;

describe('the ready stash searches', () => {
  it('each text fits the 250 characters of the search box and each name is its own', () => {
    expect(searches().filter(({ text }) => text.length > SEARCH_BOX_LENGTH)).toEqual([]);
    expect(new Set(searches().map(({ name }) => name)).size).toBe(searches().length);
  });

  it('light on the recorded items exactly the ones of their kind', () => {
    const recorded = recordedItems();
    const visible = recorded.map(({ id, text }) => ({ id, text: visibleText(text) }));
    const answers = (items: readonly Item[]): unknown =>
      Object.fromEntries(searches().map(({ name }) => [name, lit(name, items)]));
    const expected: Readonly<Record<Name, readonly string[]>> = {
      'Waystones T15-16': [],
      'Waystones T11-14': [
        'items/spec-rare-map.txt',
        'tfx/waystone-rare-unidentified.txt',
        'tfx/waystone-rare.txt',
      ],
      'Waystones T1-10': [
        'items/spec-hand-magic-waystone.txt',
        'refusals/1417.txt',
        'tfx/waystone-magic.txt',
        'tfx/waystone-normal.txt',
        'tfx/waystone-rare-forsaken-path.txt',
        'tfx/waystone-rare-insane-expedition.txt',
        'tfx/waystone-rare-unidentified-t1.txt',
      ],
      'Deadly mods: avoid': [
        'items/spec-hand-magic-waystone.txt',
        'items/spec-rare-map.txt',
        'tfx/waystone-magic.txt',
        'tfx/waystone-rare-insane-expedition.txt',
        'tfx/waystone-rare.txt',
      ],
      'No deadly mods': ['tfx/waystone-normal.txt', 'tfx/waystone-rare-forsaken-path.txt'],
      'Pack size 20%+': ['items/spec-rare-map.txt', 'tfx/waystone-rare.txt'],
      'Item rarity 40%+': [],
      'Monster effectiveness 25%+': ['tfx/waystone-rare-insane-expedition.txt'],
      'Waystone drop chance 90%+': [],
      'Normal: to craft': ['tfx/waystone-normal.txt'],
      Unidentified: [
        'refusals/1417.txt',
        'tfx/waystone-rare-unidentified-t1.txt',
        'tfx/waystone-rare-unidentified.txt',
      ],
      Corrupted: [],
      Runes: ['tfx/exchange-rune.txt'],
      'Runes: Greater, Perfect': [],
      'Runes: Lesser': [],
      'Soul cores': ['tfx/exchange-soul-core.txt'],
      Idols: ['tfx/exchange-idol.txt'],
      Omens: ['refusals/332.txt', 'tfx/exchange-omen.txt'],
      'Omens: Sinistral, Dextral': [],
      'Uncut gems: all': [
        'refusals/112.txt',
        'refusals/148.txt',
        'refusals/149.txt',
        'tfx/uncut-skill-gem-level-2.txt',
        'tfx/uncut-skill-gem.txt',
        'tfx/uncut-spirit-gem.txt',
        'tfx/uncut-support-gem.txt',
      ],
      'Uncut skill gems': [
        'refusals/112.txt',
        'tfx/uncut-skill-gem-level-2.txt',
        'tfx/uncut-skill-gem.txt',
      ],
      'Uncut spirit gems': ['refusals/148.txt', 'refusals/149.txt', 'tfx/uncut-spirit-gem.txt'],
      'Uncut support gems': ['tfx/uncut-support-gem.txt'],
      'Uncut skill, spirit 19-20': [],
    };

    // 250 of items/, 52 of refusals/ and the 67 PoE2 ones of tfx/.
    expect(recorded).toHaveLength(369);
    expect(answers(visible)).toEqual(expected);
    // The advanced copy's headers and roll ranges change no answer, whichever of the two texts the game reads.
    expect(answers(recorded)).toEqual(expected);
  });

  // Read once for the file: every case only filters it.
  const known = ee2Items();
  const starts =
    (...names: readonly string[]) =>
    ({ id }: Ee2Item): boolean =>
      names.some((name) => id.startsWith(name));
  const tiers =
    (from: number, to: number) =>
    ({ id }: Ee2Item): boolean => {
      const tier = Number(/^Waystone \(Tier (\d+)\)$/u.exec(id)?.[1] ?? 0);
      return tier >= from && tier <= to;
    };
  const tagged =
    (tag: string) =>
    ({ tags }: Ee2Item): boolean =>
      tags.includes(tag);

  it.each([
    ['Waystones T15-16', 2, tiers(15, 16)],
    ['Waystones T11-14', 4, tiers(11, 14)],
    ['Waystones T1-10', 10, tiers(1, 10)],
    ['Runes', 227, tagged('rune')],
    [
      'Runes: Greater, Perfect',
      34,
      (item: Ee2Item) => tagged('rune')(item) && starts('Greater ', 'Perfect ')(item),
    ],
    ['Runes: Lesser', 14, tagged('rune_lesser')],
    ['Soul cores', 52, tagged('soul_core')],
    ['Idols', 31, tagged('idol')],
    ['Omens', 50, ({ category }: Ee2Item) => category === 'Omen'],
    ['Omens: Sinistral, Dextral', 14, starts('Omen of Sinistral ', 'Omen of Dextral ')],
    ['Uncut gems: all', 47, ({ category }: Ee2Item) => category === 'UncutSkillGem'],
    ['Uncut skill gems', 23, starts('Uncut Skill Gem')],
    ['Uncut spirit gems', 18, starts('Uncut Spirit Gem')],
    ['Uncut support gems', 6, starts('Uncut Support Gem')],
    [
      'Uncut skill, spirit 19-20',
      4,
      starts(
        ...['Uncut Skill Gem (Level 19)', 'Uncut Skill Gem (Level 20)'],
        ...['Uncut Spirit Gem (Level 19)', 'Uncut Spirit Gem (Level 20)'],
      ),
    ],
  ] as const)(
    '%s lights its %i items of 1.0 and no other item EE2 knows',
    (name, count, isKind) => {
      const ofKind = known.filter(isKind).map(({ id }) => id);

      expect(lit(name, known)).toEqual(ofKind);
      expect(ofKind).toHaveLength(count);
    },
  );

  it('tell the deadly waystone modifiers of 1.0 from the others', () => {
    const advanced = [...DEADLY_MODS, ...OTHER_MODS].map((id) => ({ id, text: waystone(id) }));
    const visible = advanced.map(({ id, text }) => ({ id, text: visibleText(text) }));

    expect(lit('Deadly mods: avoid', visible)).toEqual(DEADLY_MODS);
    expect(lit('Deadly mods: avoid', advanced)).toEqual(DEADLY_MODS);
    expect(lit('No deadly mods', visible)).toEqual(OTHER_MODS);
    expect(lit('No deadly mods', advanced)).toEqual(OTHER_MODS);
  });

  it.each([
    ['Pack size 20%+', { property: 'Pack Size', below: [8, 19], from: [20, 34, 100] }],
    ['Item rarity 40%+', { property: 'Item Rarity', below: [4, 39], from: [40, 52, 120] }],
    [
      'Monster effectiveness 25%+',
      { property: 'Monster Effectiveness', below: [9, 24], from: [25, 30, 45, 100] },
    ],
    [
      'Waystone drop chance 90%+',
      { property: 'Waystone Drop Chance', below: [60, 89], from: [90, 100, 135] },
    ],
  ] as const)('%s lights from its threshold up', (name, { property, below, from }) => {
    const line = (value: number): string => `${property}: +${String(value)}% (augmented)`;
    const items = [...below, ...from].map((value) => ({
      id: line(value),
      text: waystone(line(value)),
    }));

    expect(lit(name, items)).toEqual(from.map(line));
  });

  it('Corrupted lights a corrupted waystone and no other corrupted item', () => {
    const items = [
      { id: 'corrupted waystone', text: waystone('--------\nCorrupted') },
      { id: 'waystone', text: waystone('Monsters are Armoured') },
      { id: 'corrupted ring', text: 'Item Class: Rings\nRarity: Rare\nRuby Ring\nCorrupted' },
    ];

    expect(lit('Corrupted', items)).toEqual(['corrupted waystone']);
  });
});
