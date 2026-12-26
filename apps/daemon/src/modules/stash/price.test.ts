// @layer unit. S29 R14, AC11: the stash items' price over a stored PoE1 pass's body.
import type { StashItemDraft } from '@exile-workbench/store';
import { describe, expect, it } from 'vitest';
import { priceItems, stashPricesOf, type StashPass } from './price.ts';

const item = (itemId: string, over: Partial<StashItemDraft>): StashItemDraft => ({
  itemId,
  typeLine: 'Heavy Belt',
  baseType: 'Heavy Belt',
  name: '',
  frameType: 0,
  stackSize: null,
  ilvl: null,
  ...over,
});

const unique = (name: string, baseType: string): StashItemDraft =>
  item(name, { name, baseType, typeLine: baseType, frameType: 3 });
const stack = (typeLine: string): StashItemDraft => item(typeLine, { typeLine, frameType: 5 });
const rare = () => item('r', { name: 'Grim Bite', typeLine: 'Vaal Regalia', frameType: 2 });

/** Synthetic: the recorded dense fixture holds no unique block and no currencyOverviews. */
const body = (): string =>
  JSON.stringify({
    currencyOverviews: [
      { type: 'Currency', lines: [{ name: 'Divine Orb', chaos: 200 }] },
      { type: 'Fragment', lines: [{ name: 'Sacrifice at Dusk', chaos: 3 }] },
    ],
    itemOverviews: [
      { type: 'Essence', lines: [{ name: 'Divine Orb', chaos: 1 }] },
      { type: 'Scarab', lines: [{ name: 'Breach Scarab', chaos: 9 }] },
      { type: 'Relic', lines: [{ name: 'Sanctum Relic', chaos: 2, variant: '' }] },
      { type: 'Map', lines: [{ name: 'Vaal Temple Map', chaos: 60 }] },
      { type: 'BaseType', lines: [{ name: 'Stygian Vise', chaos: 5000, variant: '84' }] },
      { type: 'Fossil', lines: [{ name: 'Vaal Regalia', chaos: 3 }] },
      {
        type: 'UniqueAccessory',
        lines: [
          { name: 'Headhunter', chaos: 5000, variant: 'Leather Belt' },
          { name: 'Mageblood', chaos: 40_000 },
          { name: 'Mageblood', chaos: 7, variant: 'Foulborn' },
        ],
      },
      {
        type: 'UniqueArmour',
        lines: [
          { name: 'Shavronne', chaos: 900, variant: 'Occultist Vestment, 6L' },
          { name: 'Shavronne', chaos: 800, variant: 'Occultist Vestment, 5L' },
          { name: 'Shavronne', chaos: 90, variant: 'Occultist Vestment' },
          { name: 'Shavronne', chaos: 1, variant: 'Simple Robe' },
          { name: 'Tabula', chaos: 12, variant: '6L' },
        ],
      },
      { type: 'UniqueRelic', lines: [{ name: 'Kaom', chaos: 70 }] },
    ],
  });

const pass = (): StashPass => {
  const prices = stashPricesOf(body());
  if (prices === null) {
    throw new Error('the body holds no price block');
  }
  return { prices, divine: 200, atMs: 1 };
};

const matched = (items: readonly StashItemDraft[], p: StashPass | null) =>
  priceItems(items, p).items.map((i) => [i.itemId, i.unitChaos, i.matchKind]);

describe('stash pricing', () => {
  it("a unique matching the pass by name and a 12-stack matching by type line are exact with the pass's unit_chaos, a rare is none and null, total_chaos is the unique plus 12 times the stack price and divine_chaos the pass's divine rate, and with no pass every item is none, total_chaos null and divine_chaos null", () => {
    const items = [
      unique('Headhunter', 'Leather Belt'),
      { ...stack('Divine Orb'), stackSize: 12 },
      rare(),
    ];
    expect(matched(items, pass())).toEqual([
      ['Headhunter', 5000, 'exact'],
      ['Divine Orb', 200, 'exact'],
      ['r', null, 'none'],
    ]);
    expect(priceItems(items, pass())).toMatchObject({ totalChaos: 7400, divineChaos: 200 });

    expect(matched(items, null)).toEqual(items.map((i) => [i.itemId, null, 'none']));
    expect(priceItems(items, null)).toMatchObject({ totalChaos: null, divineChaos: null });
  });

  it('several lines of a unique answer the cheapest as approx, never the first of the block', () => {
    expect(matched([unique('Mageblood', 'Heavy Belt')], pass())).toEqual([
      ['Mageblood', 7, 'approx'],
    ]);
  });

  it('the lines naming the base type win over the rest and the 5L and 6L lines are left out', () => {
    expect(
      matched(
        [
          unique('Shavronne', 'Occultist Vestment'),
          unique('Shavronne', 'Simple Robe'),
          // No line names this base: every line that is not a link stays in.
          unique('Shavronne', 'Vaal Regalia'),
          unique('Tabula', 'Simple Robe'),
        ],
        pass(),
      ).map(([, chaos, kind]) => [chaos, kind]),
    ).toEqual([
      [90, 'exact'],
      [1, 'exact'],
      [1, 'approx'],
      [null, 'none'],
    ]);
  });

  it('every line with no variant prices its type line: currency first, then fragments, scarabs, relics and named maps', () => {
    const names = [
      'Divine Orb',
      'Sacrifice at Dusk',
      'Breach Scarab',
      'Sanctum Relic',
      'Vaal Temple Map',
    ];
    expect(matched(names.map(stack), pass())).toEqual([
      ['Divine Orb', 200, 'exact'],
      ['Sacrifice at Dusk', 3, 'exact'],
      ['Breach Scarab', 9, 'exact'],
      ['Sanctum Relic', 2, 'exact'],
      ['Vaal Temple Map', 60, 'exact'],
    ]);
    const relic = { ...unique('Kaom', 'Glorious Plate'), frameType: 9 };
    expect(matched([relic], pass())).toEqual([['Kaom', 70, 'exact']]);
  });

  it('a base whose only line names a variant, another case, a magic base and an unknown unique are none, and a stack of 0 counts one', () => {
    const items = [
      item('base', { typeLine: 'Stygian Vise' }),
      item('case', { typeLine: 'divine orb' }),
      item('magic', { typeLine: 'Vaal Regalia', frameType: 1 }),
      unique('Divine Orb', 'Divine Orb'),
    ];
    expect(matched(items, pass())).toEqual(items.map((i) => [i.itemId, null, 'none']));
    expect(priceItems([{ ...stack('Divine Orb'), stackSize: 0 }], pass()).totalChaos).toBe(200);
  });

  /** Lines as poe.ninja's Covens dense overview served them on 09.12.2026, trimmed; the modifier lines are synthetic. */
  const visceraPass = (): StashPass => {
    const prices = stashPricesOf(
      JSON.stringify({
        itemOverviews: [
          {
            type: 'Viscera',
            lines: [
              { name: "Coven Queen's Crown", variant: '#% more Maximum Life', chaos: 5460 },
              {
                name: "Coven Queen's Crown",
                variant: '+# to maximum number of Spectres',
                chaos: 210_970,
              },
              { name: "Greater Brute's Arm", variant: '#% increased Strength', chaos: 1489 },
              { name: "Greater Brute's Arm", variant: '#% increased Strength', chaos: 3 },
              {
                name: 'Greater Scorched Arm',
                variant: 'Ignites you inflict deal Damage #% Faster',
                chaos: 442,
              },
              {
                name: 'Greater Scorched Arm',
                variant: 'Ignites you inflict deal Damage #% Faster',
                chaos: 442,
              },
              {
                name: "Greater Skeletal Warrior's Leg",
                variant: 'You and Allies within # metres deal # to # additional Cold Damage',
                chaos: 1241,
              },
            ],
          },
          { type: 'BaseType', lines: [{ name: 'Stygian Vise', chaos: 5000, variant: '84' }] },
        ],
      }),
    );
    if (prices === null) {
      throw new Error('the body holds no price block');
    }
    return { prices, divine: 200, atMs: 1 };
  };
  const organ = (typeLine: string, mods: readonly string[]) => ({
    ...item(typeLine, { typeLine, baseType: typeLine }),
    mods,
  });

  it.each([
    [
      'one line of the matched variant is exact',
      "Coven Queen's Crown",
      ['12% more Maximum Life'],
      5460,
      'exact',
    ],
    [
      'a template of several numbers matches',
      "Greater Skeletal Warrior's Leg",
      ['You and Allies within 6 metres deal 10 to 20 additional Cold Damage'],
      1241,
      'exact',
    ],
    [
      'lines of one key at one price are exact',
      'Greater Scorched Arm',
      ['Ignites you inflict deal Damage 12% Faster'],
      442,
      'exact',
    ],
    [
      'lines of one key at different prices answer the cheapest as approx',
      "Greater Brute's Arm",
      ['5% increased Strength'],
      3,
      'approx',
    ],
    ['no modifier line is none', "Greater Brute's Arm", [], null, 'none'],
    ['a modifier no line names is none', "Greater Brute's Arm", ['+25 to Strength'], null, 'none'],
    [
      'two variants matched is none',
      "Coven Queen's Crown",
      ['12% more Maximum Life', '+1 to maximum number of Spectres'],
      null,
      'none',
    ],
    ["another block's variant is none", 'Stygian Vise', ['84'], null, 'none'],
  ] as const)('a Viscera: %s', (...row) => {
    const [, typeLine, mods, chaos, kind] = row;
    expect(matched([organ(typeLine, mods)], visceraPass())).toEqual([[typeLine, chaos, kind]]);
  });

  it('a priced Viscera row holds no modifier lines', () => {
    const row = priceItems(
      [organ("Coven Queen's Crown", ['12% more Maximum Life'])],
      visceraPass(),
    );
    expect(row.items[0]).not.toHaveProperty('mods');
  });

  it('a body with no readable block holds no prices', () => {
    expect([stashPricesOf('{}'), stashPricesOf('not json'), stashPricesOf('[]')]).toEqual([
      null,
      null,
      null,
    ]);
  });
});
