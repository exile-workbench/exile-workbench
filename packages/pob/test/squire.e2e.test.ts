// @layer e2e. The Squire on a real PoB: his numbers and gear apart from the player's, a change on him, a build and an import that give him no gear.
import { join } from 'node:path';
import { loadScaledMs } from '@exile-workbench/config/testing';
import { describe, expect, it } from 'vitest';
import { NO_GEAR_FACTS } from '../src/engine/squire-facts.testkit.ts';
import { gapsIn, poe2Character, corpusPassives } from './import.testkit.ts';
import { measuredOf, outputDifferences, sharedEngine, xmlOf, type Ask } from './corpus.testkit.ts';
import { empty, put, rune } from './kinds-items.testkit.ts';
import {
  hisGear,
  hisGroupOffXml,
  hisOutputs,
  HIS,
  noGearInSumXml,
  noGearXml,
  normalItem,
  otherMainXml,
  PLAIN_GLOVES,
  playersOutputs,
  playersSetXml,
  squireXml,
  summonSquire,
  twoSkillsXml,
  weakXml,
} from './squire.testkit.ts';
import { refusalOf, toldOf } from './try.testkit.ts';

const ENGINE_MS = loadScaledMs(60_000);
const onEngine = sharedEngine();

const measured = async (ask: Ask, xml: string) =>
  measuredOf(await ask({ op: 'measure', xml, changes: [] }));

const HIS_SLOTS = [
  'Squire Weapon 1',
  'Squire Helmet',
  'Squire Body Armour',
  'Squire Gloves',
  'Squire Boots',
] as const;

describe('a build with a Squire', () => {
  it(
    'gives the numbers PoB counts for him, his skill and the items he wears',
    async () => {
      const { outputs, facts } = await onEngine('pob2', async (ask) => measured(ask, squireXml()));

      for (const [name, value] of Object.entries(HIS)) {
        expect(outputs.get(name), name).toBeCloseTo(value, 4);
      }
      expect(facts.squire).toEqual({
        ...{ itemSetId: 2, itemSet: 'sq', skill: 'Whirling Assault', disabled: null },
        level: 95,
        // Level 20 of his gem gives 120 of each. Two of the gems in it ask for Strength alone, one for Intelligence alone, one for Dexterity and Intelligence.
        attributes: {
          str: { total: 846, from: { gem: 120, socketed: 100, gear: 220, rest: 406 } },
          dex: { total: 160, from: { gem: 120, socketed: 25, gear: 15, rest: 0 } },
          int: { total: 210, from: { gem: 120, socketed: 75, gear: 15, rest: 0 } },
        },
        unmet: [],
        // The config of the build counts all the Rage that Rage III in him gives.
        ...{ stronger: null, rage: { now: 30, most: 30 } },
        // He is the main skill here, so his pass is the main one.
        read: facts.config.read,
      });
      expect(facts.config.read).toContain('playerInSquirePresence');
      const his = facts.items.filter(({ slot }) => slot.startsWith('Squire '));
      expect(new Set(his.map(({ slot, use }) => `${slot} ${use}`))).toEqual(
        new Set(HIS_SLOTS.map((slot) => `${slot} on`)),
      );
      expect(facts.spareItems.filter(({ id }) => his.some((item) => item.id === id))).toEqual([]);
    },
    ENGINE_MS,
  );

  // Only PoB's own pass tells how many it assumes.
  it(
    'counts every different skill in him as used while the config is silent, and names how many',
    async () => {
      const [silent, two, one] = await onEngine(
        'pob2',
        async (ask) =>
          [
            await measured(ask, twoSkillsXml(null)),
            await measured(ask, twoSkillsXml(2)),
            await measured(ask, twoSkillsXml(1)),
          ] as const,
      );

      expect(silent.facts.config.placeholder.get('squireSkillsUsed')).toBe(2);
      expect(outputDifferences(silent.outputs, two.outputs)).toEqual([]);
      expect(one.outputs.get('Squire.CombinedDPS')).toBeLessThan(
        Number(two.outputs.get('Squire.CombinedDPS')),
      );
    },
    ENGINE_MS,
  );

  it(
    'gives the same numbers for him while the player measures another skill, whose own numbers his pass does not move',
    async () => {
      const both = await onEngine('pob2', async (ask) => measured(ask, otherMainXml()));
      const plain = await onEngine('pob2', async (ask) => measured(ask, otherMainXml()), [
        join(import.meta.dirname, 'no-squire-pass.lua'),
      ]);

      expect(both.facts.mainSkill?.name).toBe('Tornado');
      // His pass leaves the list of the main one alone.
      expect(both.facts.config.read).toEqual(plain.facts.config.read);
      for (const [name, value] of Object.entries(HIS)) {
        expect(both.outputs.get(name), name).toBeCloseTo(value, 4);
      }
      expect([...hisOutputs(plain.outputs)]).toEqual([]);
      expect(outputDifferences(plain.outputs, playersOutputs(both.outputs))).toEqual([]);
    },
    ENGINE_MS,
  );

  // PoB shows an option by what its main pass read: one that hangs on a line of his gear is known to his own pass alone.
  it(
    'names the option a line of his gear hangs on while the player measures another skill',
    async () => {
      const armour = [
        ...['Rarity: RARE', 'Test Coat', 'Runemastered Knight Armour', 'Implicits: 0'],
        '100% increased Evasion Rating when on Full Life',
      ].join('\n');
      const changes = [put('Squire Body Armour', armour)];
      const { facts } = await onEngine('pob2', async (ask) =>
        measuredOf(await ask({ op: 'measure', xml: otherMainXml(), changes })),
      );
      expect(facts.squire?.read).toContain('minionsConditionFullLife');
      expect(facts.config.read).not.toContain('minionsConditionFullLife');
    },
    ENGINE_MS,
  );

  it(
    "starts his pass from an empty cache and leaves PoB's own as it was",
    async () => {
      const { outputs } = await onEngine('pob2', async (ask) => measured(ask, otherMainXml()), [
        join(import.meta.dirname, 'squire-pass-cache.lua'),
      ]);
      expect(outputs.get('Test.passes')).toBe(1);
      expect(outputs.get('Test.cacheKept')).toBe(true);
    },
    ENGINE_MS,
  );

  // The staff asks for level 78 and 127 Dexterity, the gloves for level 65, the boots for level 80.
  it(
    "names what he wears without the level or the attribute for it, by his own and not the character's",
    async () => {
      const { outputs, facts } = await onEngine('pob2', async (ask) => measured(ask, weakXml()), [
        join(import.meta.dirname, 'squire-cannot-wear.lua'),
      ]);

      expect(facts.squire?.level).toBe(59);
      expect(facts.squire?.unmet).toEqual([
        { slot: 'Squire Weapon 1', what: 'level', need: 78, have: 59 },
        { slot: 'Squire Weapon 1', what: 'dex', need: 127, have: 124 },
        { slot: 'Squire Gloves', what: 'level', need: 65, have: 59 },
        { slot: 'Squire Boots', what: 'level', need: 80, have: 59 },
      ]);
      const told = [...outputs].filter(([name]) => name.startsWith('Test.'));
      expect(new Map(told)).toEqual(
        new Map([
          [
            'Test.Squire Weapon 1',
            'needs level 78, the Squire has 59; needs 127 Dexterity, the Squire has 124',
          ],
          ['Test.Squire Gloves', 'needs level 65, the Squire has 59'],
          ['Test.Squire Boots', 'needs level 80, the Squire has 59'],
        ]),
      );
    },
    ENGINE_MS,
  );

  it(
    'says nothing of him while his group is off',
    async () => {
      const off = await onEngine('pob2', async (ask) => measured(ask, hisGroupOffXml()));
      expect(off.facts).not.toHaveProperty('squire');
      expect([...hisOutputs(off.outputs)]).toEqual([]);
    },
    ENGINE_MS,
  );
});

describe('a change on the Squire', () => {
  it(
    'moves his numbers and not the player, and names what stayed on the old item',
    async () => {
      const { base, after, notes } = await onEngine('pob2', async (ask) =>
        toldOf(
          await ask({
            op: 'try',
            xml: otherMainXml(),
            changes: [put('Squire Gloves', PLAIN_GLOVES)],
          }),
        ),
      );

      expect(after.outputs.get('Squire.CombinedDPS')).toBeLessThan(HIS['Squire.CombinedDPS']);
      expect(after.outputs.get('Squire.Life')).toBeLessThan(HIS['Squire.Life']);
      expect(
        outputDifferences(playersOutputs(base.outputs), playersOutputs(after.outputs)),
      ).toEqual([]);
      expect(after.facts.items.find(({ slot }) => slot === 'Squire Gloves')?.base).toBe(
        'Knightly Mitts',
      );
      expect(after.facts.items.find(({ slot }) => slot === 'Gloves')).toEqual(
        base.facts.items.find(({ slot }) => slot === 'Gloves'),
      );
      expect(notes.touched).toEqual([{ kind: 'slot', slot: 'Squire Gloves' }]);
      expect(notes.leftBehind.map(({ kind }) => kind)).toContain('rune');
    },
    ENGINE_MS,
  );

  it(
    'takes a rune, empties a slot and survives a save',
    async () => {
      const [saved, again] = await onEngine('pob2', async (ask) => {
        const changes = [rune('Squire Boots', 1, 'Iron Rune'), empty('Squire Helmet')];
        const made = measuredOf(await ask({ op: 'measure', xml: squireXml(), changes }));
        return [made, await measured(ask, made.xml)];
      });

      expect(saved.facts.items.map(({ slot }) => slot)).not.toContain('Squire Helmet');
      expect(again.facts.items.find(({ slot }) => slot === 'Squire Boots')?.sockets[0]).toEqual({
        rune: 'Iron Rune',
      });
      expect(outputDifferences(saved.outputs, again.outputs)).toEqual([]);
    },
    ENGINE_MS,
  );

  it.each([
    [
      'a bow',
      { slot: 'Squire Weapon 1', base: 'Crude Bow' },
      'does not go into the slot Squire Weapon 1',
    ],
    [
      'boots',
      { slot: 'Squire Gloves', base: 'Rough Greaves' },
      'does not go into the slot Squire Gloves',
    ],
    ['a ring', { slot: 'Squire Ring 1', base: 'Iron Ring' }, 'the build has no slot Squire Ring 1'],
  ])(
    'refuses %s he cannot wear',
    async (_, { slot, base }, words) => {
      const text = ['Rarity: NORMAL', base, 'Implicits: 0'].join('\n');
      const refusal = await onEngine('pob2', async (ask) =>
        refusalOf(await ask({ op: 'try', xml: squireXml(), changes: [put(slot, text)] })),
      );
      expect(refusal.message).toContain(words);
    },
    ENGINE_MS,
  );

  it(
    'is refused in a build that has none',
    async () => {
      const changes = [put('Squire Gloves', PLAIN_GLOVES)];
      const refusal = await onEngine('pob2', async (ask) =>
        refusalOf(await ask({ op: 'try', xml: xmlOf('p2-made-two-sets'), changes })),
      );
      expect(refusal).toMatchObject({ code: 'unknown-slot' });
    },
    ENGINE_MS,
  );
});

describe('a Squire the build gives no gear', () => {
  it(
    "has no number, and none of the player's gear counts as his",
    async () => {
      const { outputs, facts } = await onEngine('pob2', async (ask) => measured(ask, noGearXml()));

      expect(facts.squire).toEqual(NO_GEAR_FACTS);
      expect([...outputs.keys()].filter((name) => /^(?:Squire|Minion)\./u.test(name))).toEqual([]);
      expect(facts.items.filter(({ slot }) => slot.startsWith('Squire '))).toEqual([]);
    },
    ENGINE_MS,
  );

  it.each(['in use', 'first'] as const)(
    "has none where his gem names the player's set, the one %s",
    async (named) => {
      const { outputs, facts } = await onEngine('pob2', async (ask) =>
        measured(ask, playersSetXml(named)),
      );
      expect(facts.squire).toEqual(NO_GEAR_FACTS);
      expect(facts.items.filter(({ slot }) => slot.startsWith('Squire '))).toEqual([]);
      expect([...hisOutputs(outputs)]).toEqual([]);
    },
    ENGINE_MS,
  );

  // The aura of his gloves would reach the player otherwise, though the answer says that he has no gear.
  it(
    "gives the player no aura of the player's own other set, which his gem names",
    async () => {
      const gloves = `${PLAIN_GLOVES.replace('NORMAL', 'RARE\nTest')}\nAllies in your Presence deal 50% increased Damage`;
      const xml = playersSetXml('first')
        .replace('mainSocketGroup="2"', 'mainSocketGroup="4"')
        .replace('activeItemSet="2"', 'activeItemSet="1"');
      const [plain, worn] = await onEngine('pob2', async (ask) => {
        const made = async (text: string) => {
          const changes = [put('Gloves', text)];
          const inFirst = measuredOf(await ask({ op: 'measure', xml, changes }));
          return measured(ask, inFirst.xml.replace('activeItemSet="1"', 'activeItemSet="2"'));
        };
        return [await made(PLAIN_GLOVES), await made(gloves)] as const;
      });
      expect(plain.facts.squire?.itemSet).toBeNull();
      expect(outputDifferences(plain.outputs, worn.outputs)).toEqual([]);
    },
    ENGINE_MS,
  );

  it(
    "leaves no sum over the marked skills that counts the player's staff as his",
    async () => {
      const changes = [empty('Weapon 2'), put('Weapon 1', normalItem('Bolting Quarterstaff'))];
      const { outputs } = await onEngine('pob2', async (ask) =>
        measuredOf(await ask({ op: 'measure', xml: noGearInSumXml(), changes })),
      );
      expect(outputs.has('FullDPS')).toBe(false);
      expect(outputs.has('FullDotDPS')).toBe(false);
    },
    ENGINE_MS,
  );

  it(
    'takes an item by a change, which makes him a set of his own',
    async () => {
      const staff = normalItem('Bolting Quarterstaff');
      const { after } = await onEngine('pob2', async (ask) =>
        toldOf(
          await ask({
            op: 'try',
            xml: noGearXml(),
            changes: [put('Squire Weapon 1', staff)],
          }),
        ),
      );
      expect(after.facts.squire?.itemSet).toBe('Squire');
      expect(after.outputs.get('Squire.CombinedDPS')).toBeGreaterThan(0);
    },
    ENGINE_MS,
  );
});

describe('an import with a Squire', () => {
  const character = async (ask: Ask) => {
    const made = poe2Character(await corpusPassives(ask));
    return { ...made, level: 96, skills: [summonSquire()] };
  };

  it(
    'puts his gear on him and names each line of it PoB does not read',
    async () => {
      const { made, gaps } = await onEngine('pob2', async (ask) =>
        gapsIn(ask, 'poe2', { ...(await character(ask)), squire: hisGear() }),
      );

      expect(made.placed).toContainEqual({ id: 'his-staff', slot: 'Squire Weapon 1' });
      expect(made.placed).toContainEqual({ id: 'his-gloves', slot: 'Squire Gloves' });
      expect(made.outputs.get('Squire.CombinedDPS')).toBeGreaterThan(0);
      expect(gaps.map(({ what }) => what)).toContain(
        '"A line nobody knows" of Some Post, Bolting Quarterstaff',
      );
      // The test character's own.
      expect(gaps.flatMap(({ kind, what }) => (kind === 'item' ? [what] : []))).toEqual([
        'Iron Ring',
      ]);
    },
    ENGINE_MS,
  );

  it(
    'says that the JSON lacks his gear, and shows no number of his',
    async () => {
      const { made, gaps } = await onEngine('pob2', async (ask) =>
        gapsIn(ask, 'poe2', await character(ask)),
      );

      expect([...hisOutputs(made.outputs)]).toEqual([]);
      expect(gaps).toContainEqual({
        kind: 'item',
        what: 'the gear of the Squire',
        reason:
          'the JSON has no `squire` list: his damage and his hit pool are not measured. Give his items by `change` in the slots `Squire Weapon 1`, `Squire Weapon 2`, `Squire Helmet`, `Squire Body Armour`, `Squire Gloves`, `Squire Boots`',
      });
    },
    ENGINE_MS,
  );
});
