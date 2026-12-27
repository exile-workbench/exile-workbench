// @layer e2e. The kinds `item`, `empty`, `anoint` and `rune` and the lists `runes` and `items` on PoB 2, all on one engine.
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
  NO_BASE,
  noSlot,
  offHand,
  partsIn,
  plain,
  put,
  rare,
  rune,
  storedApart,
  worn,
  wrongRefusals,
  type Refused,
  type Tries,
} from './kinds-items.testkit.ts';

const GAME_MS = loadScaledMs(240_000);

const ENTHUSIAST = 'anoint: Allocates Gem Enthusiast';
const RESISTANCE = '+1% to all Maximum Elemental Resistances';
const AMULET = plain('Azure Amulet', '+40 to maximum Life');
const GLOVES = rare('Vaal Gloves', 'Sockets: S', 'Implicits: 0', '+40 to maximum Life');
const enchanted = (base: string, ...enchants: readonly string[]): string =>
  rare(
    base,
    `Implicits: ${String(enchants.length)}`,
    ...enchants.map((line) => `{enchant}${line}`),
  );

const flameblastTries = (): Tries => ({
  'half read': [
    put('Ring 1', rare('Iron Ring', 'Arrows sing', '+60 to maximum Life', 'Birds sing')),
  ],
  'as it reads': [put('Amulet', AMULET)],
  carried: [put('Amulet', AMULET, 'anoint')],
  written: [
    put('Amulet', `${enchanted('Azure Amulet', 'Allocates Gem Enthusiast')}\n+40 to maximum Life`),
  ],
  // As the game and the trade site copy it.
  'written as a copy': [
    put(
      'Amulet',
      [
        ...[
          'Rarity: Rare',
          'Trial Piece',
          'Azure Amulet',
          '--------',
          'Item Level: 80',
          '--------',
        ],
        ...['Allocates Gem Enthusiast (enchant)', '--------', '+40 to maximum Life'],
      ].join('\n'),
    ),
  ],
  'an anoint no tree has': [put('Amulet', enchanted('Azure Amulet', 'Allocates Gem Enthusiasm'))],
  'onto a corrupted one': [put('Amulet', `${AMULET}\nCorrupted`, 'anoint')],
  'off one with two enchants': [
    put('Amulet', enchanted('Azure Amulet', RESISTANCE, 'Allocates Gem Enthusiast')),
    put('Amulet', AMULET, 'anoint'),
  ],
  'over an anoint': [anoint(10_423)],
  'over an enchant': [put('Amulet', enchanted('Azure Amulet', RESISTANCE)), anoint(10_423)],
  'the anoint off below an enchant': [
    put('Amulet', enchanted('Azure Amulet', RESISTANCE, 'Allocates Gem Enthusiast')),
    anoint('none'),
  ],
  'one socket': [put('Gloves', GLOVES)],
  'one socket, carried': [put('Gloves', GLOVES, 'runes')],
  'one socket, by hand': [put('Gloves', GLOVES), rune('Gloves', 1, 'Greater Glacial Rune')],
  'a rune in corrupted gloves': [rune('Gloves', 3, 'Greater Desert Rune')],
});
const flameblastRefused = (): Refused => ({
  'a shield beside a staff': [
    'does-not-fit: Trial Piece, Oak Buckler (Buckler) does not go into the slot Weapon 2 beside Oblivion Pole, Roaring Staff',
    put('Weapon 2', plain('Oak Buckler')),
  ],
  'a ring of PoE1': [NO_BASE, put('Ring 1', plain('Coral Ring'))],
  'a text that is no item': [NO_BASE, put('Ring 1', 'a ring')],
  'a belt on a finger': [
    'does-not-fit: Trial Piece, Utility Belt (Belt) does not go into the slot Ring 1',
    put('Ring 1', plain('Utility Belt')),
  ],
  'a third ring': [noSlot('Ring 3'), put('Ring 3', plain('Iron Ring'))],
  'a socket not taken': [noSlot('Jewel 2491'), put('Jewel 2491', plain('Sapphire'))],
  'no such slot': ['unknown-slot: the build has no slot Tail', empty('Tail')],
  'an anoint on gloves': [
    'does-not-fit: Dread Claw, Vaal Gloves cannot be anointed',
    anoint(10_423, 1, 'Gloves'),
  ],
  'no such passive': ['unknown-passive: the tree has no passive 1', anoint(1)],
  'a rune in no socket': [
    'does-not-fit: Dread Claw, Vaal Gloves has 3 sockets',
    rune('Gloves', 4, 'Greater Desert Rune'),
  ],
  'a rune in an amulet': [
    'does-not-fit: Corruption Heart, Azure Amulet has no socket',
    rune('Amulet', 1, 'Greater Desert Rune'),
  ],
  'a rune the item does not take': [
    "does-not-fit: Greater Desert Rune does not go into Atziri's Splendour, Sacrificial Regalia",
    rune('Body Armour', 1, 'Greater Desert Rune'),
  ],
  'no such rune': [
    'unknown-rune: PoB has no rune Rune of Nobody',
    rune('Gloves', 1, 'Rune of Nobody'),
  ],
});

const twoSetsTries = (): Tries => ({
  'a staff, the quiver out first': [empty('Weapon 2'), put('Weapon 1', plain('Roaring Staff'))],
  'a rune out': [rune('Body Armour', 2, 'None')],
  'a rune beside an equal one': [rune('Body Armour', 2, 'Greater Body Rune')],
  'the other weapon set': [
    put('Weapon 1 Swap', plain('Grand Spear', '300% increased Physical Damage')),
  ],
  'a flask': [put('Flask 1', 'Rarity: NORMAL\nUltimate Life Flask')],
});
const twoSetsRefused = (): Refused => ({
  'a staff beside a quiver': [
    offHand('Corpus Quiver, Broadhead Quiver', 'Trial Piece, Roaring Staff'),
    put('Weapon 1', plain('Roaring Staff')),
  ],
  'a mana flask for life': [
    'does-not-fit: Ultimate Mana Flask (Flask) does not go into the slot Flask 1',
    put('Flask 1', 'Rarity: NORMAL\nUltimate Mana Flask'),
  ],
});

const asksOfPoe2 = async (ask: Ask) => ({
  corpus: await compareItemCases(ask, 'pob2'),
  same: await compareWorn(ask, 'p2-flameblast'),
  flameblast: await askAll(ask, 'p2-flameblast', flameblastTries()),
  twoSets: await askAll(ask, 'p2-made-two-sets', twoSetsTries()),
  refusals: [
    ...(await wrongRefusals(ask, 'p2-flameblast', flameblastRefused())),
    ...(await wrongRefusals(ask, 'p2-made-two-sets', twoSetsRefused())),
  ],
  stored: await storedApart(ask, 'p2-flameblast', [
    rune('Gloves', 3, 'Greater Desert Rune'),
    put('Amulet', AMULET, 'anoint'),
  ]),
  gloves: await listed(ask, 'p2-flameblast', { list: 'runes', slot: 'Gloves', socket: 1 }),
  body: await listed(ask, 'p2-flameblast', { list: 'runes', slot: 'Body Armour', socket: 1 }),
  amulet: await listed(ask, 'p2-flameblast', { list: 'runes', slot: 'Amulet', socket: 1 }),
  rings: await listed(ask, 'p2-made-two-sets', { list: 'items', slot: 'Ring 1' }),
  offHands: await listed(ask, 'p2-made-two-sets', { list: 'items', slot: 'Weapon 2' }),
});

describe('items of PoE2', () => {
  let got: Awaited<ReturnType<typeof asksOfPoe2>>;
  beforeAll(async () => {
    got = await withEngine('pob2', asksOfPoe2);
  }, GAME_MS);

  it('every item case equals its expected file', () => {
    const cases = { 'empty-slot': 7, 'equip-text': 2, anoint: 3, rune: 3 };
    expect(got.corpus).toEqual({ cases, wrong: [] });
  });

  it('a worn item by its own text moves nothing and leaves nothing behind', () => {
    expect(got.same).toEqual({ slots: 17, moved: [] });
  });

  it('what does not fit the slot, the game, the socket or the item is refused with the reason', () => {
    expect(got.refusals).toEqual([]);
  });

  it('a two-handed weapon goes in once the off hand is out, and the runes that went are named', () => {
    const tried = got.twoSets('a staff, the quiver out first');
    expect([worn(tried, 'Weapon 1')?.base, worn(tried, 'Weapon 2')]).toEqual([
      'Roaring Staff',
      undefined,
    ]);
    expect(partsIn(tried.notes).left).toContain('rune: Adds 1 to 30 Lightning Damage');
  });

  it('a text PoB reads half is measured by what it read, and the other lines are named', () => {
    const tried = got.flameblast('half read');
    expect(tried.notes.notRead.map(({ line }) => line)).toEqual(['Arrows sing', 'Birds sing']);
    expect(linesOf(worn(tried, 'Ring 1'), 'explicit')).toContain('+60 to maximum Life');
  });

  it('a new amulet is measured as it reads and the lost anoint is named, `carry` places it and says so', () => {
    const [reads, carried] = [got.flameblast('as it reads'), got.flameblast('carried')];
    expect(partsIn(reads.notes)).toEqual({ left: [ENTHUSIAST], carried: [] });
    expect(linesOf(worn(reads, 'Amulet'), 'enchant')).toEqual([]);
    expect(partsIn(carried.notes)).toEqual({ left: [], carried: [ENTHUSIAST] });
    expect(apart(carried, got.flameblast('written'))).toEqual([]);
  });

  it('an anoint in the words of a copied item counts, one of a passive no tree has is named as not read', () => {
    const copied = got.flameblast('written as a copy');
    expect(linesOf(worn(copied, 'Amulet'), 'enchant')).toEqual(['Allocates Gem Enthusiast']);
    expect(copied.notes.notRead).toEqual([]);
    expect(apart(copied, got.flameblast('written'))).toEqual([]);
    const unknown = got.flameblast('an anoint no tree has');
    expect(unknown.notes.notRead.map(({ line }) => line)).toEqual(['Allocates Gem Enthusiasm']);
  });

  it('`carry` takes the anoint alone, and puts nothing on a corrupted item', () => {
    const tried = got.flameblast('off one with two enchants');
    expect(linesOf(worn(tried, 'Amulet'), 'enchant')).toEqual(['Allocates Gem Enthusiast']);
    const corrupted = got.flameblast('onto a corrupted one');
    expect(partsIn(corrupted.notes)).toEqual({ left: [ENTHUSIAST], carried: [] });
  });

  it('an anoint over an anoint names the old one, one in the place of an enchant says so', () => {
    expect(partsIn(got.flameblast('over an anoint').notes).left).toEqual([ENTHUSIAST]);
    expect(got.flameblast('over an enchant').notes.assumed).toEqual([
      `Path of Building puts the anoint in the place of the enchant "${RESISTANCE}"`,
    ]);
    const off = worn(got.flameblast('the anoint off below an enchant'), 'Amulet');
    expect(linesOf(off, 'enchant')).toEqual([RESISTANCE]);
  });

  it('runes are carried into the sockets there are, the others are named as the facts print them', () => {
    const reads = got.flameblast('one socket');
    const before = reads.base.facts.items.find(({ slot }) => slot === 'Gloves');
    const lost = linesOf(before, 'rune').map((text) => `rune: ${text}`);
    expect(lost).toHaveLength(3);
    expect(partsIn(reads.notes)).toEqual({ left: lost, carried: [] });

    const carried = got.flameblast('one socket, carried');
    const now = worn(carried, 'Gloves');
    expect(now?.sockets).toEqual([{ rune: 'Greater Glacial Rune' }]);
    expect(partsIn(carried.notes)).toEqual({
      left: lost,
      carried: ['rune: Greater Glacial Rune'],
    });
    expect(apart(carried, got.flameblast('one socket, by hand'))).toEqual([]);
  });

  it('a corrupted item takes a rune in a socket it has', () => {
    const tried = got.flameblast('a rune in corrupted gloves');
    expect(worn(tried, 'Gloves')?.states).toEqual(['corrupted']);
    expect(worn(tried, 'Gloves')?.sockets.at(2)).toEqual({ rune: 'Greater Desert Rune' });
    expect(partsIn(tried.notes).left).toEqual([]);
    expect(movedBy(tried)).not.toEqual([]);
  });

  it('a rune that goes is named, an equal line that grew is not', () => {
    const out = got.twoSets('a rune out');
    expect(worn(out, 'Body Armour')?.sockets).toEqual([
      { rune: 'Greater Body Rune' },
      { rune: null },
    ]);
    expect(partsIn(out.notes).left).toContain('rune: +18% to Fire Resistance');
    const { left } = partsIn(got.twoSets('a rune beside an equal one').notes);
    expect(left).toContain('rune: +18% to Fire Resistance');
    expect(left).not.toContain('rune: +60 to maximum Life');
  });

  it('the other weapon set and a flask take their items', () => {
    const swap = got.twoSets('the other weapon set');
    expect(worn(swap, 'Weapon 1 Swap')).toMatchObject({
      use: 'other-weapon-set',
      name: 'Trial Piece',
    });
    expect(movedBy(swap)).toEqual([]);
    expect(worn(got.twoSets('a flask'), 'Flask 1')?.base).toBe('Ultimate Life Flask');
  });

  it('a changed build reads the same after it was stored', () => {
    expect(got.stored).toEqual([]);
  });

  it('`runes` offers what the item takes and the row without the worn one', () => {
    const { names, rows, note } = got.gloves;
    expect(note).toBe('in the socket now: Greater Glacial Rune');
    expect(names).toEqual(names.toSorted((a, b) => (a < b ? -1 : 1)));
    expect(rows).toContainEqual({
      ...{ name: 'Greater Glacial Rune', marks: ['worn now'] },
      changes: [rune('Gloves', 1, 'Greater Glacial Rune')],
    });
    const without = { name: 'without the rune', marks: [], changes: [rune('Gloves', 1, 'None')] };
    expect(rows).toContainEqual(without);
    // Only soul cores go into this body armour, and its socket is empty.
    expect(got.body.names).toContain('Soul Core of Zalatl');
    expect(got.body.names.filter((name) => /Desert Rune|without the rune/.test(name))).toEqual([]);
    const reason = 'Corruption Heart, Azure Amulet has no socket 1';
    expect(got.amulet).toEqual({ rows: [], names: [], note: reason });
  });

  it('`items` offers the items of the build that fit the slot, with where each is worn', () => {
    const { names, rows } = got.rings;
    expect(names).toEqual(['Corpus Band, Sapphire Ring', 'Corpus Loop, Amethyst Ring']);
    expect(rows[1]).toMatchObject({
      changes: [{ kind: 'item', slot: 'Ring 1', carry: [] }],
      marks: ['worn in Ring 2'],
    });
    expect(got.offHands.names).toEqual(['Corpus Quiver, Broadhead Quiver']);
  });
});
