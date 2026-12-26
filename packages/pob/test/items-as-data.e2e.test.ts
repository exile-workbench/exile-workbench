// @layer e2e. S41 "An item as data": what the engine says of an item, worn or not, against the item's own text and PoB's table of bases.
import { loadScaledMs } from '@exile-workbench/config/testing';
import { describe, expect, it } from 'vitest';
import { itemIdOf } from '../src/items/item-id.ts';
import type { BuildFacts, EquippedItem, SpareItem } from '../src/engine/protocol.ts';
import { measuredOf, sharedEngine, withItem, xmlOf, type Vendor } from './corpus.testkit.ts';

const ENGINE_MS = loadScaledMs(60_000);
const withEngine = sharedEngine();

const CROWN = `Rarity: RARE
Corpus Crown
Hubris Circlet
Shaper Item
Searing Exarch Item
Item Level: 86
Quality: 10
Sockets: B-B W
Implicits: 0
{fractured}+50 to maximum Life
{crafted}+20 to Intelligence
{mutated}+10 to Strength
25% reduced Attribute Requirements
Split
Synthesised Item
Mirrored
Corrupted`;
const PLAIN_BELT = 'Rarity: NORMAL\nLeather Belt';
// 4 to 9 physical, 1.55 attacks a second, 5 % critical chance (vendor/pob1/src/Data/Bases/sword.lua).
const CHAOS_SWORD = `Rarity: RARE
Corpus Edge
Rusted Sword
Implicits: 0
Adds 10 to 20 Chaos Damage`;

const VEST = `Rarity: RARE
Corpus Coat
Armoured Vest
Quality: 20
Sockets: S S
Rune: Greater Body Rune
Rune: None
Implicits: 2
{enchant}{rune}+60 to maximum Life
{enchant}{rune}Bonded: +40 to maximum Life
{desecrated}+30% to Cold Resistance
Sanctified`;
const UNIQUE_RING = `Rarity: UNIQUE
Blackheart
Iron Ring
Implicits: 0
25% chance to Intimidate Enemies for 4 seconds on Hit
Twice Corrupted`;

type Worn = Readonly<Record<string, string>>;

/** The facts of a build with other items in some slots, and the same once more with each text as the engine wrote it. */
const factsTwice = async (
  vendor: Vendor,
  id: string,
  worn: Worn,
): Promise<{ readonly first: BuildFacts; readonly again: BuildFacts }> =>
  withEngine(vendor, async (ask) => {
    const wearing = async (texts: Worn): Promise<BuildFacts> => {
      const xml = Object.entries(texts).reduce(
        (made, [slot, text]) => withItem(made, { slot, text }),
        xmlOf(id),
      );
      return measuredOf(await ask({ op: 'measure', xml, changes: [] })).facts;
    };
    const first = await wearing(worn);
    const written = first.items.filter(({ slot }) => slot in worn);
    return {
      first,
      again: await wearing(Object.fromEntries(written.map(({ slot, text }) => [slot, text]))),
    };
  });

const inSlot = ({ items }: BuildFacts, slot: string): EquippedItem | undefined =>
  items.find((item) => item.slot === slot);

const wrongIds = (items: readonly (EquippedItem | SpareItem)[]): readonly string[] =>
  items.filter(({ id, text }) => id !== itemIdOf(text)).map(({ text }) => text);

describe('an item as data', () => {
  it(
    'PoE1: a normal, a marked rare, a weapon with no elemental damage, a flask, a cluster, and the same from its own text',
    async () => {
      const { first, again } = await factsTwice('pob1', 'p1-perforate', {
        Helmet: CROWN,
        Belt: PLAIN_BELT,
        'Weapon 1': CHAOS_SWORD,
      });

      expect(inSlot(first, 'Helmet')).toMatchObject({
        // PoB gives an item with a mutated line this first word.
        ...{ name: 'Foulborn Corpus Crown', base: 'Hubris Circlet', rarity: 'RARE' },
        ...{ type: 'Helmet', subType: 'Energy Shield', itemLevel: 86, quality: 10 },
        sockets: [
          { colour: 'B', group: 0 },
          { colour: 'B', group: 0 },
          { colour: 'W', group: 1 },
        ],
        jewelSockets: 0,
        states: ['corrupted', 'mirrored', 'split', 'synthesised'],
        influences: ['Shaper', 'Searing Exarch'],
        // The base asks for 154 Intelligence, its own line takes a quarter off.
        requires: { level: 69, str: 0, dex: 0, int: 115 },
        weapon: null,
      });
      expect(inSlot(first, 'Helmet')?.lines.map(({ marks }) => marks)).toEqual([
        ['fractured'],
        ['crafted'],
        ['mutated'],
        [],
      ]);
      expect(inSlot(first, 'Belt')).toMatchObject({
        ...{ name: '', base: 'Leather Belt', rarity: 'NORMAL', type: 'Belt', itemLevel: null },
        ...{ states: [], influences: [], weapon: null },
      });
      const { weapon, tags } = inSlot(first, 'Weapon 1') ?? {};
      expect(weapon).toMatchObject({ elementalDps: 0, attacksPerSecond: 1.55, critChance: 5 });
      expect(weapon?.physicalDps).toBeCloseTo(6.5 * 1.55, 9);
      expect(weapon?.chaosDps).toBeCloseTo(15 * 1.55, 9);
      expect(weapon?.totalDps).toBeCloseTo(21.5 * 1.55, 9);
      expect(tags).toEqual(['default', 'one_hand_weapon', 'onehand', 'sword', 'weapon']);
      expect(inSlot(first, 'Flask 1')).toMatchObject({ type: 'Flask', subType: 'Life' });
      expect(inSlot(first, 'Jewel 2491')).toMatchObject({ type: 'Jewel', subType: 'Cluster' });
      expect(wrongIds(first.items)).toEqual([]);
      // PoB 1 reads the line 'Synthesised Item' and does not write it: the one thing its text loses.
      const states = ['corrupted', 'mirrored', 'split'];
      expect(again.items).toEqual(
        first.items.map((item) => (item.slot === 'Helmet' ? { ...item, states } : item)),
      );
    },
    ENGINE_MS,
  );

  it(
    'PoE2: runes and an empty socket, states, a bow, a quiver, a charm, and the same from its own text',
    async () => {
      const { first, again } = await factsTwice('pob2', 'p2-made-two-sets', {
        'Body Armour': VEST,
        'Ring 1': UNIQUE_RING,
      });

      expect(inSlot(first, 'Body Armour')).toMatchObject({
        ...{ rarity: 'RARE', type: 'Body Armour', subType: 'Evasion', quality: 20 },
        sockets: [{ rune: 'Greater Body Rune' }, { rune: null }],
        ...{ states: ['sanctified'], influences: [], weapon: null },
      });
      expect(inSlot(first, 'Body Armour')?.lines.at(-1)?.marks).toEqual(['desecrated']);
      expect(inSlot(first, 'Ring 1')).toMatchObject({
        ...{ name: 'Blackheart', rarity: 'UNIQUE', type: 'Ring', subType: null },
        ...{ quality: null, sockets: [], states: ['corrupted'] },
      });
      // One line of the bow adds 1 to 30 lightning, at 1.34 attacks a second.
      expect(inSlot(first, 'Weapon 1')?.weapon?.elementalDps).toBeCloseTo(15.5 * 1.34, 9);
      expect(inSlot(first, 'Weapon 2')).toMatchObject({ type: 'Quiver', weapon: null });
      expect(inSlot(first, 'Charm 1')).toMatchObject({ rarity: 'MAGIC', type: 'Charm' });
      expect(wrongIds(first.items)).toEqual([]);
      expect(again.items).toEqual(first.items);
    },
    ENGINE_MS,
  );

  it(
    'an item worn in no slot of the active set stands apart, a relic too',
    async () => {
      const { items, spareItems } = await withEngine(
        'pob1',
        async (ask) =>
          measuredOf(await ask({ op: 'measure', xml: xmlOf('p1-spectre'), changes: [] })).facts,
      );

      expect([items.length, spareItems.length]).toEqual([26, 112]);
      expect(new Set(spareItems.map(({ slot, use }) => `${String(slot)} ${use}`))).toEqual(
        new Set(['null not-worn']),
      );
      expect(spareItems.find(({ rarity }) => rarity === 'RELIC')).toMatchObject({
        ...{ name: 'One cold dmg jewel', base: 'Ghastly Eye Jewel', subType: 'Abyss' },
      });
      expect(wrongIds(spareItems)).toEqual([]);
    },
    ENGINE_MS,
  );
});
