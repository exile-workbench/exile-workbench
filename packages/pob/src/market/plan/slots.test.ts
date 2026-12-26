// @layer module. The slot table against PoB's own bases and QueryMods.lua, and against the categories of the trade site that APT (PoE1), EE2 (PoE2) and PoB's helper hold.
import { bundleReader } from '@exile-workbench/config/testing';
import type { Game } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import type { SlotLookup } from '../types.ts';
import { slotsPoe1 } from './slots-poe1.ts';
import { slotsPoe2 } from './slots-poe2.ts';
import { slotRowOf, type SlotAsk } from './slots.ts';

const GAMES = [{ game: 'poe1' }, { game: 'poe2' }] as const;
const VENDOR = '../../../../../vendor/';

const readVendor = (path: string): string =>
  Buffer.from(bundleReader(new URL(VENDOR, import.meta.url))(path))
    .toString('utf8')
    .replaceAll('\r', '');
const pobPath = (game: Game, path: string): string =>
  `${game === 'poe1' ? 'pob1' : 'pob2'}/src/${path}`;
const readPob = (game: Game, path: string): string => readVendor(pobPath(game, path));

type PobBase = { readonly type: string; readonly tags: readonly string[] };

/** Every base PoB loads, the hidden ones too: a build can wear a legacy item. PoB 1 loads one file beside its list. */
const basesOf = (game: Game): readonly PobBase[] => {
  const list = readPob(game, 'Modules/Data.lua').split('local itemTypes = {')[1]?.split('}')[0];
  const names = Array.from((list ?? '').matchAll(/"(\w+)"/g), ([, name]) => name ?? '');
  return [...names, ...(game === 'poe1' ? ['wickerman'] : [])]
    .flatMap((name) => readPob(game, `Data/Bases/${name}.lua`).split('\nitemBases[').slice(1))
    .map((block) => {
      const type = /\n\ttype = "([^"]+)"/.exec(block)?.[1] ?? '';
      const subType = /\n\tsubType = "([^"]+)"/.exec(block)?.[1];
      const tags = block.split('\n\ttags = {')[1]?.split('}')[0] ?? '';
      return {
        type: subType === undefined ? type : `${type}: ${subType}`,
        tags: tags.split(',').map((tag) => tag.replace('= true', '').trim()),
      };
    });
};
/** The site's categories as the vendored pricer of the game and PoB write them. */
const categoriesOf = (game: Game): ReadonlySet<string> => {
  const pricer = `${game === 'poe1' ? 'apt' : 'ee2'}/renderer/src/web/price-check/trade/pathofexile-trade.ts`;
  const text = `${readVendor(pricer)}\n${readPob(game, 'Classes/TradeHelpers.lua')}`;
  return new Set(
    Array.from(
      text.matchAll(/["']((?:armour|weapon|accessory|flask|jewel)(?:\.[a-z]+)?)["']/g),
      ([, id]) => id ?? '',
    ),
  );
};

const ask = (slot: string, more: Partial<SlotAsk> = {}): SlotAsk => ({
  slot,
  baseType: null,
  tags: [],
  type: null,
  ...more,
});
/** What a lookup says, short: the category, the types it asks to choose from, or the reason. */
const said = (lookup: SlotLookup): string => {
  if (lookup.ok) {
    return lookup.row.category;
  }
  const { refusal } = lookup;
  return refusal.code === 'bad-arguments' ? refusal.types.join(', ') : refusal.reason;
};
const tableOf = (game: Game) => (game === 'poe1' ? slotsPoe1() : slotsPoe2());

describe('the slot table', () => {
  it('names every base type of a gear slot or refuses it, both games', () => {
    const found = GAMES.map(({ game }) => {
      const { rows, refused } = tableOf(game);
      const named = new Set([
        ...Object.entries(rows).flatMap(([name, { types }]) => types ?? [name]),
        ...Object.keys(refused),
      ]);
      const unnamed = [...new Set(basesOf(game).map(({ type }) => type))].filter(
        (type) => !named.has(type),
      );
      // The site has one category for every subtype of an armour, a worn one goes by its type's row.
      const armour =
        /^(?:Helmet|Body Armour|Gloves|Boots|Shield|Tower Shield|Targe|Crest Shield|Buckler): /;
      return {
        game,
        noRow: unnamed.filter((type) => !named.has(type.split(':')[0] ?? '')),
        byTypeAlone: unnamed.filter((type) => !armour.test(type)),
      };
    });

    expect(found).toEqual([
      {
        game: 'poe1',
        noRow: [],
        byTypeAlone: ['One Handed Sword: Thrusting', 'Amulet: Talisman'],
      },
      { game: 'poe2', noRow: [], byTypeAlone: [] },
    ]);
    expect(basesOf('poe1').length).toBeGreaterThan(1000);
    expect(basesOf('poe2').length).toBeGreaterThan(1000);
  });

  it.each(GAMES)('holds no type PoB has no base of, $game', ({ game }) => {
    const { rows, refused } = tableOf(game);
    const known = new Set(basesOf(game).flatMap(({ type }) => [type, type.split(':')[0] ?? '']));
    const named = [
      ...Object.entries(rows).flatMap(([name, { types }]) => types ?? [name]),
      ...Object.keys(refused),
    ];

    expect(named.filter((type) => !known.has(type))).toEqual([]);
  });

  it.each(GAMES)(
    "holds only the site's categories and keys of QueryMods.lua, $game",
    ({ game }) => {
      const rows = Object.values(tableOf(game).rows);
      const categories = categoriesOf(game);
      const queryMods = readPob(game, 'Data/QueryMods.lua');

      expect(rows.map((row) => row.category).filter((id) => !categories.has(id))).toEqual([]);
      expect(
        rows
          .map((row) => row.queryModsKey)
          .filter((key) => !queryMods.includes(`\n\t\t\t["${key}"] = {`)),
      ).toEqual([]);
    },
  );

  /** The lines of each key of QueryMods.lua by its sections, a rune apart: it is no line of the item. */
  const rolledIn = (game: Game): ReadonlySet<string> => {
    const sections = readPob(game, 'Data/QueryMods.lua').split(/\n\t(?=\["\w+"\] = \{)/u);
    const own = sections.filter((section) => !section.startsWith('["Rune"]'));
    return new Set(
      own.flatMap((section) =>
        Array.from(section.matchAll(/\n\t{3}\["(\w+)"\] = \{/gu), ([, key]) => key ?? ''),
      ),
    );
  };

  it('has rolled lines in QueryMods.lua for every row of PoE1, and for all but the shields of PoE2', () => {
    const without = GAMES.map(({ game }) => {
      const rolled = rolledIn(game);
      return Object.entries(tableOf(game).rows)
        .filter(([, { queryModsKey }]) => !rolled.has(queryModsKey))
        .map(([name]) => name);
    });

    expect(without).toEqual([[], ['Tower Shield', 'Targe', 'Crest Shield', 'Buckler']]);
  });

  // PoB gives a category the lines its bases can roll when it finds them by this name: where it does not, query-lines.lua makes them (`MISSED`).
  it('names the rows whose bases PoB 2 does not find for its file as query-lines.lua does', () => {
    const generator = readPob('poe2', 'Classes/TradeQueryGenerator.lua');
    const names = new Map(
      Array.from(generator.matchAll(/\n\t\["(\w+)"\] = \{ ("[^}]*") ?\}/gu), ([, key, list]) => [
        key ?? '',
        Array.from((list ?? '').matchAll(/"([^"]+)"/gu), ([, name]) => name ?? ''),
      ]),
    );
    const bases = new Set(basesOf('poe2').map(({ type }) => type));
    const missed = Object.values(slotsPoe2().rows)
      .map(({ queryModsKey }) => queryModsKey)
      .filter((key) => !(names.get(key) ?? []).some((name) => bases.has(name)));

    const weights = Buffer.from(
      bundleReader(new URL('../../engine/lua/', import.meta.url))('query-lines.lua'),
    ).toString('utf8');
    const made = /local MISSED = \{([^}]*)\}/u.exec(weights)?.[1] ?? '';
    const named = made.split(',').map((each) => each.split(' = ')[0]?.trim() ?? '');
    expect(new Set(missed)).toEqual(new Set(named.filter((name) => name !== '')));
    expect(missed).toContain('Quarterstaff');
  });

  // Since EE2 66029a3d the site has no armour.shield: PoB's tags name the kind of a shield, a tower shield has none. PoB has a type for each since 4e6c7b154.
  const SHIELD_CATEGORY_OF_TAG = [
    ['buckler', 'armour.buckler'],
    ['targe', 'armour.targe'],
    ['crest', 'armour.crestshield'],
  ] as const;

  it('takes each shield to the trade category of its kind: buckler, targe, crest shield, else tower shield', () => {
    const shields = basesOf('poe2').filter(({ type }) =>
      /^(?:Tower Shield|Targe|Crest Shield|Buckler)/.test(type),
    );
    const wrong = shields.filter(({ type, tags }) => {
      const right =
        SHIELD_CATEGORY_OF_TAG.find(([tag]) => tags.includes(tag))?.[1] ?? 'armour.towershield';
      const byTag = said(slotRowOf('poe2', ask('Weapon 2', { baseType: type, tags })));
      const byType = said(slotRowOf('poe2', ask('Weapon 2', { type: type.split(':')[0] ?? '' })));
      return byTag !== right || byType !== right;
    });

    expect(wrong).toEqual([]);
    expect(shields.length).toBeGreaterThan(100);
  });

  it.each([
    ['poe2', 'Weapon 2', 'Tower Shield: Armour', 'armour.towershield', 'TowerShield'],
    ['poe2', 'Weapon 2', 'Targe: Armour/Evasion', 'armour.targe', 'Targe'],
    ['poe2', 'Weapon 2', 'Crest Shield: Armour/Energy Shield', 'armour.crestshield', 'CrestShield'],
    ['poe2', 'Weapon 2', 'Buckler: Evasion', 'armour.buckler', 'Buckler'],
    ['poe1', 'Weapon 2', 'Shield: Evasion', 'armour.shield', 'Shield'],
    ['poe2', 'Weapon 2', 'Quiver', 'armour.quiver', 'Quiver'],
    ['poe2', 'Weapon 2', 'Focus', 'armour.focus', 'Focus'],
    ['poe2', 'Weapon 1', 'Quarterstaff', 'weapon.warstaff', 'Quarterstaff'],
    ['poe1', 'Weapon 1', 'Staff: Warstaff', 'weapon.warstaff', 'Staff'],
    ['poe1', 'Weapon 2', 'Dagger: Rune Dagger', 'weapon.runedagger', 'Dagger'],
    ['poe1', 'Weapon 1', 'One Handed Sword: Thrusting', 'weapon.onesword', '1HSword'],
    ['poe2', 'Weapon 1 Swap', 'Bow', 'weapon.bow', 'Bow'],
    ['poe2', 'Weapon 2 Set 3', 'Focus', 'armour.focus', 'Focus'],
    ['poe2', 'Charm 3', 'Charm', 'flask.charm', 'Charm'],
    ['poe2', 'Flask 1', 'Flask: Life', 'flask.life', 'LifeFlask'],
    ['poe2', 'Jewel 7960', 'Jewel: Radius', 'jewel', 'RadiusJewel'],
    ['poe2', 'Ring 1 Jewel Socket 1', 'Jewel', 'jewel', 'BaseJewel'],
    ['poe1', 'Jewel 7960', 'Jewel', 'jewel', 'BaseJewel'],
    ['poe1', 'Belt Abyssal Socket 1', 'Jewel: Abyss', 'jewel.abyss', 'AbyssJewel'],
    ['poe1', 'Flask 5', 'Flask: Utility', 'flask', 'Flask'],
  ] as const)('%s: %s with a %s is %s, weighed as %s', (...row) => {
    const [game, slot, baseType, category, key] = row;
    expect(slotRowOf(game, ask(slot, { baseType }))).toMatchObject({
      ok: true,
      row: { game, slot, category, queryModsKey: key },
    });
  });

  it('searches a slot of the Squire as the slot of the character, in PoE2 alone', () => {
    const his = (game: Game) =>
      slotRowOf(game, ask('Squire Weapon 2', { baseType: 'Shield: Armour' }));
    const row = slotRowOf('poe2', ask('Squire Weapon 2', { baseType: 'Tower Shield: Armour' }));

    expect(row).toMatchObject({ row: { slot: 'Squire Weapon 2', queryModsKey: 'TowerShield' } });
    expect(said(his('poe1'))).toBe('the slot table has no search of a Shield for Squire Weapon 2');
    // An empty hand of his goes by what is in his other one.
    expect(said(slotRowOf('poe2', ask('Squire Weapon 2', { otherHand: 'Two Hand Mace' })))).toBe(
      'the slot table has nothing for Squire Weapon 2 beside a Two Hand Mace',
    );
    expect(said(slotRowOf('poe2', ask('Squire Ring 1')))).toBe('accessory.ring');
  });

  it.each([
    ['poe1', 'Jewel 7960', 'Jewel: Cluster', 'Jewel: Cluster: PoB'],
    ['poe1', 'Flask 1', 'Flask: Hybrid', 'lists no lines'],
    ['poe2', 'Leg 1', 'Transcendent Limb: Transcendent Leg', 'lists no lines'],
    ['poe2', 'Weapon 1', 'Harpoon', 'Harpoon: the slot table has no row for it'],
    ['poe2', 'Helmet', 'Ring', 'no search of a Ring for Helmet'],
  ] as const)('%s: refuses %s with a %s and says why', (...row) => {
    const [game, slot, baseType, reason] = row;
    const lookup = slotRowOf(game, ask(slot, { baseType }));

    expect(lookup).toMatchObject({ ok: false, refusal: { code: 'slot-not-searchable' } });
    expect(said(lookup)).toContain(reason);
  });

  it('does not trade a worn weapon for another type', () => {
    const askFor = (type: string) =>
      said(slotRowOf('poe2', ask('Weapon 1', { baseType: 'Two Hand Mace', type })));

    expect(askFor('Bow')).toBe('Two Hand Mace');
    expect(askFor('Two Hand Mace')).toBe('weapon.twomace');
  });
});

describe('an empty slot', () => {
  it('needs a type where several fit and names them', () => {
    const weapon = said(slotRowOf('poe2', ask('Weapon 1')));

    expect(slotRowOf('poe2', ask('Jewel 7960'))).toEqual({
      ok: false,
      refusal: {
        code: 'bad-arguments',
        reason: 'Jewel 7960 is empty and takes several types: name one of them in `type`',
        types: ['Jewel', 'Jewel: Radius'],
      },
    });
    expect(weapon.split(', ')).toEqual(
      expect.arrayContaining(['Bow', 'Spear', 'Quarterstaff', 'Wand']),
    );
    expect(weapon).not.toContain('Shield');
    expect(said(slotRowOf('poe2', ask('Weapon 1', { type: 'Quarterstaff' })))).toBe(
      'weapon.warstaff',
    );
    expect(slotRowOf('poe2', ask('Jewel 7960', { type: 'Jewel: Radius' }))).toMatchObject({
      row: { category: 'jewel', queryModsKey: 'RadiusJewel' },
    });
  });

  it('of the Squire offers what PoB lets him hold, and refuses the rest', () => {
    const tools = readPob('poe2', 'Modules/ItemTools.lua');
    const data = readPob('poe2', 'Modules/Data.lua');
    const weapons = data.split('\ndata.weaponTypeInfo = {')[1]?.split('\n}')[0] ?? '';
    const melee = new Set(
      Array.from(weapons.matchAll(/\["([^"]+)"\] = \{[^}]*melee = true/gu), ([, name]) => name),
    );
    // PoB's rule. Where it reads another way, the list of what is not for him is read again too.
    expect(tools).toContain('if minionType ~= "Squire" or item.base.tags.shield then');
    expect(tools).toContain(
      'return item.base.weapon and info and info.melee and item.type ~= "Talisman"',
    );
    const canHold = ({ type, tags }: PobBase): boolean =>
      tags.includes('shield') || (melee.has(type.split(':')[0]) && type !== 'Talisman');
    const holds = (slot: string): readonly string[] => {
      const fits = basesOf('poe2').filter(canHold);
      const names = Object.entries(slotsPoe2().rows)
        .filter(([, row]) => row.slots.includes(slot))
        .map(([name]) => name);
      return names.filter((name) => fits.some(({ type }) => (type.split(':')[0] ?? '') === name));
    };
    const offered = (slot: string) => said(slotRowOf('poe2', ask(slot))).split(', ');

    expect(offered('Squire Weapon 1')).toEqual(holds('Weapon 1'));
    expect(offered('Squire Weapon 2')).toEqual(holds('Weapon 2'));
    expect(offered('Squire Weapon 1')).toContain('Quarterstaff');
    expect(offered('Squire Weapon 2')).toContain('Tower Shield');
    // The character's own hands are as they were.
    expect(offered('Weapon 1')).toEqual(expect.arrayContaining(['Bow', 'Talisman', 'Trap']));
    expect(said(slotRowOf('poe2', ask('Squire Weapon 1', { type: 'Bow' })))).toBe(
      holds('Weapon 1').join(', '),
    );
  });

  it('refuses a type it does not take, and one no search is made for', () => {
    const socket = (type: string) => said(slotRowOf('poe1', ask('Jewel 7960', { type })));

    expect(socket('Bow')).toBe('Jewel, Jewel: Abyss');
    expect(socket('Jewel: Cluster')).toContain('lists no lines');
  });

  it('with one type needs none', () => {
    expect(said(slotRowOf('poe2', ask('Ring 1')))).toBe('accessory.ring');
    expect(said(slotRowOf('poe2', ask('Charm 1')))).toBe('flask.charm');
    expect(said(slotRowOf('poe1', ask('Helmet Abyssal Socket 2')))).toBe('jewel.abyss');
  });

  it('that no row takes is refused', () => {
    expect(said(slotRowOf('poe1', ask('Graft 1')))).toBe('the slot table has nothing for Graft 1');
  });

  it.each([
    ['poe2', 'Weapon 2', 'Bow', 'armour.quiver'],
    [
      'poe2',
      'Weapon 2',
      'Two Hand Mace',
      'the slot table has nothing for Weapon 2 beside a Two Hand Mace',
    ],
    ['poe2', 'Weapon 2 Swap', 'Wand', 'Sceptre, Tower Shield, Targe, Crest Shield, Buckler, Focus'],
    ['poe1', 'Weapon 2', 'Wand', 'Shield, Wand'],
    ['poe1', 'Weapon 1', 'Quiver', 'weapon.bow'],
  ] as const)('%s: %s beside a %s takes %s', (...row) => {
    const [game, slot, otherHand, fits] = row;
    expect(said(slotRowOf(game, ask(slot, { otherHand })))).toEqual(fits);
  });

  it('beside a one-handed weapon or a shield takes no two-handed one', () => {
    const offHand = said(slotRowOf('poe2', ask('Weapon 2', { otherHand: 'One Hand Mace' }))).split(
      ', ',
    );
    const mainHand = said(
      slotRowOf('poe2', ask('Weapon 1', { otherHand: 'Tower Shield: Armour' })),
    ).split(', ');

    expect(offHand).toEqual(
      expect.arrayContaining(['Tower Shield', 'Targe', 'Crest Shield', 'Buckler', 'Focus', 'Claw']),
    );
    expect(offHand).not.toContain('Quiver');
    expect(offHand).not.toContain('Spear');
    expect(mainHand).toEqual(expect.arrayContaining(['Spear', 'Wand', 'One Hand Mace']));
    expect(mainHand).not.toContain('Two Hand Mace');
  });
});
