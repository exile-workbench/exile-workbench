// @layer e2e. S41 R2, R8, R9: the kinds `item`, `empty` and `anoint` on PoB 1, all on one engine.
import { loadScaledMs } from '@exile-workbench/config/testing';
import { beforeAll, describe, expect, it } from 'vitest';
import { withEngine, type Ask } from './corpus.testkit.ts';
import {
  anoint,
  apart,
  askAll,
  compareItemCases,
  compareWorn,
  empty,
  linesOf,
  listed,
  movedBy,
  offHand,
  partsIn,
  plain,
  put,
  rare,
  rune,
  worn,
  wrongRefusals,
  type Refused,
  type Tries,
} from './kinds-items.testkit.ts';

const GAME_MS = loadScaledMs(240_000);

const CITRINE = plain('Citrine Amulet');
const strangled = (second: string): string =>
  `Rarity: UNIQUE\nStranglegasp\nOnyx Amulet\nImplicits: 2\n{crafted}Allocates Sentinel\n{crafted}Allocates ${second}\nCan have 3 additional Enchantment Modifiers`;
const uniqueRing = (chosen: string): string =>
  `Rarity: UNIQUE\nTrial Piece\nCoral Ring\nVariant: Old\nVariant: New\n${chosen}Implicits: 0\n{variant:1}+10 to maximum Life\n{variant:2}+90 to maximum Life`;
const SPEED = '20% increased Movement Speed';
const ELDRITCH = rare('Hydrascale Boots', 'Searing Exarch Item', 'Implicits: 1', SPEED);
const socketed = (base: string, sockets: string): string =>
  rare(base, `Sockets: ${sockets}`, 'Implicits: 0');

const vortexTries = (): Tries => ({
  'a staff, the shield out first': [empty('Weapon 2'), put('Weapon 1', plain('Maelstrom Staff'))],
  'as it reads': [put('Amulet', CITRINE)],
  carried: [put('Amulet', CITRINE, 'anoint')],
  written: [
    put('Amulet', rare('Citrine Amulet', 'Implicits: 1', '{crafted}Allocates Prodigal Perfection')),
  ],
  'the second of two anoints': [put('Amulet', strangled('Cruel Preparation')), anoint(10_115, 2)],
  'the second in its text': [put('Amulet', strangled('Prodigal Perfection'))],
  'two anoints': [put('Amulet', strangled('Cruel Preparation'))],
  'two anoints, one carried': [
    put('Amulet', strangled('Cruel Preparation')),
    put('Amulet', CITRINE, 'anoint'),
  ],
  'a helmet': [put('Helmet', socketed('Deicide Mask', 'B-B-B-B'))],
  boots: [put('Boots', ELDRITCH), put('Boots', socketed('Hydrascale Boots', 'R-R-R-R'))],
  'boots, carried': [
    put('Boots', ELDRITCH),
    put('Boots', socketed('Hydrascale Boots', 'R-R-R-R'), 'implicits'),
  ],
  'two sockets': [put('Gloves', socketed('Fingerless Silk Gloves', 'B B'))],
  pairs: [put('Body Armour', socketed('Vaal Regalia', 'B-B B-B B-B'))],
  'no word of sockets': [put('Body Armour', plain('Vaal Regalia'))],
  'no variant chosen': [put('Ring 1', uniqueRing(''))],
  'the first variant': [put('Ring 1', uniqueRing('Selected Variant: 1\n'))],
  'a range': [put('Ring 1', plain('Coral Ring', '+(50-70) to maximum Life'))],
  'a flask': [put('Flask 1', 'Rarity: NORMAL\nGranite Flask')],
  'a jewel': [put('Jewel 36634', plain('Cobalt Jewel', '+9% to all Elemental Resistances'))],
  'the other weapon set': [put('Weapon 1 Swap', plain('Imbued Wand', '+90 to maximum Life'))],
});
const vortexRefused = (): Refused => ({
  'a staff beside a shield': [
    offHand('Loath Sanctuary, Vaal Spirit Shield', 'Trial Piece, Maelstrom Staff'),
    put('Weapon 1', plain('Maelstrom Staff')),
  ],
  'a second anoint where one goes': [
    'does-not-fit: Apocalypse Noose, Citrine Amulet holds at most 1 anoint',
    anoint(19_144, 2),
  ],
  'a rune': ['does-not-fit: Path of Exile 1 has no runes', rune('Gloves', 1, 'Body Rune')],
});

const asksOfPoe1 = async (ask: Ask) => ({
  corpus: await compareItemCases(ask, 'pob1'),
  same: await compareWorn(ask, 'p1-perforate'),
  vortex: await askAll(ask, 'p1-vortex', vortexTries()),
  perforate: await askAll(ask, 'p1-perforate', { 'a cluster out': [empty('Jewel 2491')] }),
  refusals: await wrongRefusals(ask, 'p1-vortex', vortexRefused()),
  runes: await listed(ask, 'p1-vortex', { list: 'runes', slot: 'Gloves', socket: 1 }),
});

describe('items of PoE1', () => {
  let got: Awaited<ReturnType<typeof asksOfPoe1>>;
  beforeAll(async () => {
    got = await withEngine('pob1', asksOfPoe1);
  }, GAME_MS);

  it('every item case equals its expected file', () => {
    const cases = { 'empty-slot': 24, 'equip-text': 2, anoint: 1 };
    expect(got.corpus).toEqual({ cases, wrong: [] });
  });

  it('a worn item by its own text moves nothing, a cluster with its passives too', () => {
    expect(got.same).toEqual({ slots: 29, moved: [] });
  });

  it('what does not fit is refused with the reason, and there are no runes', () => {
    expect(got.refusals).toEqual([]);
    const note = 'Path of Exile 1 has no runes';
    expect(got.runes).toEqual({ rows: [], names: [], note });
  });

  it('a two-handed weapon goes in once the shield is out', () => {
    const tried = got.vortex('a staff, the shield out first');
    expect([worn(tried, 'Weapon 1')?.use, worn(tried, 'Weapon 2')]).toEqual(['on', undefined]);
  });

  it('the anoint of the worn amulet is named, and its worth counts only when `carry` places it', () => {
    const [reads, carried] = [got.vortex('as it reads'), got.vortex('carried')];
    const lost = 'anoint: Allocates Prodigal Perfection';
    expect(partsIn(reads.notes)).toEqual({ left: [lost], carried: [] });
    expect(partsIn(carried.notes)).toEqual({ left: [], carried: [lost] });
    expect(apart(carried, got.vortex('written'))).toEqual([]);
    expect(apart(reads, got.vortex('written'))).not.toEqual([]);
  });

  it('an amulet with two anoints: each has its line, and as many are carried as fit', () => {
    const second = got.vortex('the second of two anoints');
    const lines = ['Allocates Sentinel', 'Allocates Prodigal Perfection'];
    expect(linesOf(worn(second, 'Amulet'), 'enchant')).toEqual(lines);
    expect(apart(second, got.vortex('the second in its text'))).toEqual([]);
    expect(apart(second, got.vortex('two anoints'))).not.toEqual([]);
    const { carried } = partsIn(got.vortex('two anoints, one carried').notes);
    expect(carried).toEqual(['anoint: Allocates Sentinel']);
  });

  it('a lost enchant is named, and eldritch implicits are carried when asked', () => {
    const lost = 'implicit: 24% increased Earthquake Area of Effect';
    expect(partsIn(got.vortex('a helmet').notes).left).toEqual([lost]);
    expect(linesOf(worn(got.vortex('boots'), 'Boots'), 'implicit')).toEqual([]);
    const carried = got.vortex('boots, carried');
    expect(linesOf(worn(carried, 'Boots'), 'implicit')).toEqual([SPEED]);
    expect(partsIn(carried.notes).carried).toEqual([`implicit: ${SPEED}`]);
  });

  it('fewer sockets or links than the gems need are said, since PoB counts the gems all the same', () => {
    const few = got.vortex('two sockets');
    expect(few.notes.assumed).toEqual([
      'a group of 4 linked gems sits in Gloves, the most the new item links is 1: Path of Building still counts all 4',
    ]);
    expect(few.after.facts.warnings).toContain('You have too many gems in your Gloves slot');
    const pairs = got.vortex('pairs');
    expect(pairs.notes.assumed).toEqual([
      'a group of 6 linked gems sits in Body Armour, the most the new item links is 2: Path of Building still counts all 6',
    ]);
    expect(pairs.after.facts.warnings.filter((line) => line.includes('too many gems'))).toEqual([]);
  });

  it('what PoB picks where the text is silent is said: a variant, a roll, the sockets', () => {
    const [first, open] = [got.vortex('the first variant'), got.vortex('no variant chosen')];
    expect(linesOf(worn(first, 'Ring 1'), 'explicit')).toEqual(['+10 to maximum Life']);
    expect(linesOf(worn(open, 'Ring 1'), 'explicit')).toEqual(['+90 to maximum Life']);
    const said = [first, open, got.vortex('a range'), got.vortex('no word of sockets')];
    expect(said.map(({ notes }) => notes.assumed)).toEqual([
      [],
      ['the text of Trial Piece, Coral Ring chooses no variant: measured as New'],
      [
        'the text of Trial Piece, Coral Ring gives no roll for 1 line with a range: measured at 50 % of it',
      ],
      [
        'the text of Trial Piece, Vaal Regalia names no sockets: measured with 6, the most linked 6',
      ],
    ]);
  });

  it('a flask, a jewel socket and the other weapon set take their items', () => {
    expect(worn(got.vortex('a flask'), 'Flask 1')).toMatchObject({
      base: 'Granite Flask',
      use: 'on',
    });
    const jewel = got.vortex('a jewel');
    expect(worn(jewel, 'Jewel 36634')).toMatchObject({ name: 'Trial Piece', use: 'on' });
    expect(movedBy(jewel)).not.toEqual([]);
    expect(movedBy(got.vortex('the other weapon set'))).toEqual([]);
  });

  it('a cluster that goes names the passives it takes with it', () => {
    const { removed, leftBehind } = got.perforate('a cluster out').notes;
    expect(removed).toHaveLength(14);
    expect(removed).toContainEqual({ id: 65_770, name: 'Furious Assault' });
    expect(leftBehind).toEqual([]);
  });
});
