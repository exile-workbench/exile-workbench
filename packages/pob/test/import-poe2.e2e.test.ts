// @layer e2e. A made PoE2 character with a thing of each kind through the module's reader, a real PoB, the list of what is missing and the text before the numbers.
import { loadScaledMs } from '@exile-workbench/config/testing';
import { describe, expect, it } from 'vitest';
import type { Imported } from '../src/engine/protocol.ts';
import type { PassiveWeaponSet } from '../src/engine/taken-passive.ts';
import { importText } from '../src/import/gaps.ts';
import { pointsAtLeastOf, type AtLeast } from '../src/import/points.ts';
import { statesOf } from '../src/import/states.ts';
import { sharedEngine, xmlOf, type Ask } from './corpus.testkit.ts';
import { corpusPassives, gapsIn, gem, item, poe2Character, support } from './import.testkit.ts';
import { add, remove, rowsFor } from './paths.testkit.ts';
import { toldOf } from './try.testkit.ts';

const ENGINE_MS = loadScaledMs(60_000);
const onEngine = sharedEngine();

const rune = (id: string, name: string, socket: number) =>
  item(id, name, { inventoryId: '', frameType: 5, socket });
const open = (...types: readonly ('rune' | 'jewel')[]) =>
  types.map((type, group) => ({ group, type }));

/** One thing of each kind PoB has a place for, and one of each it has none for. */
const wholeCharacter = (passives: Awaited<ReturnType<typeof corpusPassives>>) => {
  const made = poe2Character(passives);
  return {
    ...made,
    level: 30,
    equipment: [
      ...made.equipment,
      item('body', 'Rusted Cuirass', {
        ...{ inventoryId: 'BodyArmour', frameType: 2, name: 'Some Shell' },
        ...{ sockets: open('rune', 'rune'), explicitMods: ['A line nobody knows'] },
        socketedItems: [rune('r1', 'Iron Rune', 0), rune('r2', 'Desert Rune', 1)],
      }),
      item('helm', 'Rusted Greathelm', {
        ...{ inventoryId: 'Helm', frameType: 2, name: 'Some Helm', sockets: open('jewel') },
        socketedItems: [
          { ...rune('in-helm', 'Sapphire', 0), frameType: 2, name: 'Vivid', explicitMods: [] },
        ],
      }),
      item('gloves', 'Unheard Mitts', { inventoryId: 'Gloves' }),
      item('boots', 'Rough Greaves', { inventoryId: 'Boots' }),
      item('ring', 'Iron Ring', { inventoryId: 'Ring' }),
      item('ring2', 'Ruby Ring', { inventoryId: 'Ring2' }),
      item('amulet', 'Crimson Amulet', { inventoryId: 'Amulet' }),
      item('belt', 'Rawhide Belt', { inventoryId: 'Belt' }),
      item('flask', 'Lesser Life Flask', { inventoryId: 'Flask' }),
      item('chakra', 'Desert Rune', { inventoryId: 'Chakra', x: 2 }),
    ],
    skills: [
      gem('Lightning Arrow', [support('Pierce I'), support('Rage I'), support('No Such Support')]),
      gem('Herald of Thunder'),
      gem('Fireball'),
      // He wears a bow and a sceptre.
      gem('Whirling Slash'),
      gem('No Such Skill', [support('Pierce I')]),
    ],
    passives: { ...made.passives, hashes: [...made.passives.hashes, 999_999] },
  };
};

const whole = async (ask: Ask) => {
  const character = wholeCharacter(await corpusPassives(ask));
  return { character, ...(await gapsIn(ask, 'poe2', character)) };
};

describe('a PoE2 character', () => {
  it(
    'every item, jewel, rune, gem and passive is placed or named',
    async () => {
      const { character, made, gaps } = await onEngine('pob2', whole);

      const placed = made.placed.map(({ id, slot }) => `${id}: ${slot}`);
      expect(new Set(placed)).toEqual(
        new Set([
          ...['bow: Weapon 1', 'quiver: Weapon 2', 'sceptre: Weapon 1 Swap', 'charm: Charm 1'],
          ...['body: Body Armour', 'helm: Helmet', 'in-helm: Helmet Jewel Socket 1'],
          ...['boots: Boots', 'ring: Ring 1', 'ring2: Ring 2', 'amulet: Amulet', 'belt: Belt'],
          ...['flask: Flask 1', 'jewel: Jewel 26725'],
        ]),
      );
      expect(gaps.map(({ kind, what }) => `${kind} ${what}`)).toEqual([
        'item Iron Ring',
        'item Unheard Mitts',
        'item Desert Rune',
        'skill No Such Support',
        'skill No Such Skill',
        'skill Whirling Slash',
        'passive 1 passives, by id: 999999',
        'line "A line nobody knows" of Some Shell, Rusted Cuirass',
      ]);
      // With the three items named above: the whole list of the JSON, and the jewels.
      expect(placed.length + 3).toBe(character.equipment.length + character.jewels.length + 1);

      const worn = made.facts.items.find(({ slot }) => slot === 'Body Armour');
      expect(worn?.sockets).toEqual([{ rune: 'Iron Rune' }, { rune: 'Desert Rune' }]);

      const gems = made.facts.skillGroups
        .filter(({ grantedBy }) => grantedBy === null)
        .map((group) => group.gems.map(({ name }) => name));
      expect(gems).toEqual([
        ['Lightning Arrow', 'Pierce I', 'Rage I'],
        ['Herald of Thunder'],
        ['Fireball'],
        ['Whirling Slash'],
      ]);

      const { allocated } = made.facts.passives;
      const asked = made.facts.passives.asked.filter((id) => id !== 999_999);
      const held = new Set(allocated.map(({ id }) => id));
      expect(asked.length).toBeGreaterThan(50);
      expect(asked.filter((id) => !held.has(id))).toEqual([]);
    },
    ENGINE_MS,
  );
});

describe('a skill PoB leaves out', () => {
  it(
    'is named with its reason',
    async () => {
      const { gaps } = await onEngine('pob2', whole);
      const reasons = gaps.filter(({ kind }) => kind === 'skill').map(({ reason }) => reason);
      const unknown = 'Path of Building does not know this gem, it is not in the build';
      expect(reasons).toEqual([
        unknown,
        `${unknown}, and its supports went with it: Pierce I`,
        'Path of Building counts it for nothing: Main Hand weapon is not usable with this skill',
      ]);
    },
    ENGINE_MS,
  );

  it(
    'too when it cannot be paid for',
    async () => {
      const { gaps } = await onEngine('pob2', async (ask) => {
        const made = poe2Character(await corpusPassives(ask));
        const costly = {
          ...gem('Fireball'),
          properties: [{ name: 'Level', values: [['40', 0]] }],
        };
        return gapsIn(ask, 'poe2', {
          ...{ ...made, level: 2, jewels: [], equipment: made.equipment.slice(0, 1) },
          skills: [costly, gem('Herald of Ash'), gem('Herald of Ice'), gem('Herald of Thunder')],
          passives: { ...made.passives, hashes: [], specialisations: {} },
        });
      });
      expect(gaps.map(({ what, reason }) => `${what}: ${reason}`)).toEqual([
        expect.stringMatching(/^Fireball: it cannot be paid for: not enough .*mana/u),
        expect.stringMatching(
          /^one or more that reserve Spirit: the unreserved Spirit is negative/u,
        ),
      ]);
    },
    ENGINE_MS,
  );
});

/** The first passive one point away in `weaponSet`, tried with the points the character spends and without them. */
const spareOf = async (ask: Ask, made: Imported, weaponSet: PassiveWeaponSet) => {
  const near = { list: 'passives', within: 1, types: 'all', weaponSet } as const;
  const listed = await ask({ op: 'list', xml: made.xml, ask: near });
  const rows = listed.ok && 'rows' in listed.value ? listed.value.rows : [];
  const row = rows.find((each) => 'changes' in each && each.marks.length === 0);
  if (row === undefined || !('changes' in row)) {
    throw new Error(`no passive one point away in weapon set ${String(weaponSet)}`);
  }
  const triedWith = async (atLeast: AtLeast) =>
    toldOf(await ask({ op: 'try', xml: made.xml, changes: row.changes, ...atLeast })).notes.path;
  const pointsAtLeast = pointsAtLeastOf('poe2', made.facts);
  return { estimate: await triedWith({}), spent: await triedWith({ pointsAtLeast }) };
};

describe('the points of a character', () => {
  it(
    'are at least what the character spends when PoB estimate is lower',
    async () => {
      const { main, setTwo } = await onEngine('pob2', async (ask) => {
        const { made } = await whole(ask);
        return { main: await spareOf(ask, made, 0), setTwo: await spareOf(ask, made, 2) };
      });

      // Level 30 with the passives of a level 88 build: PoB's estimate grants far fewer than it spends.
      expect(main.estimate?.points).toBe(1);
      expect(main.estimate?.pointsSpare).toBeLessThan(-1);
      // As loaded it has none to spare and none it lacks: the one point of the row is the only one over.
      expect(main.spent?.pointsSpare).toBe(-1);
      expect(setTwo.estimate?.pointsSpare).toBeLessThan(-1);
      expect(setTwo.spent?.pointsSpare).toBe(-1);
    },
    ENGINE_MS,
  );
});

describe('a quest reward', () => {
  it(
    'is taken and given back on the tree for no point, a choice with its name',
    async () => {
      const rows = await onEngine('pob2', async (ask) =>
        rowsFor(ask, xmlOf('p2-made-two-sets'), {
          taken: [add(7753)],
          chosen: [add(22_820, { pick: { choice: 'Sun Clan Relic' } })],
          givenBack: [remove(46_213)],
        }),
      );

      const moved = rows.map(({ row, told }) => {
        const of = (name: string) =>
          Number(told?.after.outputs.get(name)) - Number(told?.base.outputs.get(name));
        return [row.name, of('Spirit'), of('CharmLimit'), told?.notes.path?.points ?? null];
      });
      expect(moved).toEqual([
        ['taken', 10, 0, 0],
        ['chosen', 0, 1, 0],
        ['givenBack', -30, 0, null],
      ]);
    },
    ENGINE_MS,
  );

  it(
    'comes with an import as GGG gives it, and is counted once',
    async () => {
      const { made, gaps } = await onEngine('pob2', async (ask) => {
        const { passives, ...rest } = poe2Character(await corpusPassives(ask));
        return gapsIn(ask, 'poe2', {
          ...{ ...rest, equipment: [], skills: [], jewels: [] },
          passives: {
            ...passives,
            hashes: [...passives.hashes, 22_820],
            skill_overrides: { 22820: { name: 'Kabala Clan Relic' } },
          },
        });
      });

      expect(made.facts.passives.questRewards).toEqual({ taken: 10, of: 19 });
      expect(made.outputs.get('Spirit')).toBe(100);
      expect(gaps.filter(({ kind }) => kind === 'passive')).toEqual([]);
    },
    ENGINE_MS,
  );
});

describe('a quest reward with a choice', () => {
  const importWith = async (choices: Readonly<Record<string, object>>, level = 88) =>
    onEngine('pob2', async (ask) => {
      const { passives, ...rest } = poe2Character(await corpusPassives(ask));
      return gapsIn(ask, 'poe2', {
        ...{ ...rest, level, equipment: [], skills: [], jewels: [] },
        passives: {
          ...passives,
          hashes: [...passives.hashes, ...Object.keys(choices).map(Number)],
          skill_overrides: choices,
        },
      });
    });
  const linesOf = ({ made }: Awaited<ReturnType<typeof importWith>>, id: number) =>
    made.facts.passives.allocated.find((passive) => passive.id === id)?.lines;

  it(
    'is imported by what it gives where two choices have one name, and by the name alone where one has it',
    async () => {
      const name = 'Goddess of Justice';
      const mana = ['30% increased [Mana] Recovery from [Flask|Flasks]'];
      const [life, taken] = [
        await importWith({
          64768: { name, stats: ['30% increased [Life] Recovery from [Flask|Flasks]'] },
        }),
        await importWith({ 64768: { name, stats: mana }, 22820: { name: 'Sun Clan Relic' } }),
      ];
      expect(linesOf(life, 64_768)).toEqual(['30% increased Life Recovery from Flasks']);
      expect(linesOf(taken, 64_768)).toEqual(['30% increased Mana Recovery from Flasks']);
      expect(linesOf(taken, 22_820)).toContain('30% increased Charm Effect Duration');
      expect(taken.made.facts.passives.questRewards).toEqual({ taken: 11, of: 19 });
      expect(taken.gaps.filter(({ kind }) => kind === 'passive')).toEqual([]);
    },
    ENGINE_MS,
  );

  it(
    'PoB does not know gives nothing, is not counted as taken and is named',
    async () => {
      const { made, gaps } = await importWith({
        22820: { name: 'New Relic', stats: ['+2 Charm Slots'] },
        64768: { name: 'Goddess of Justice' },
      });
      expect(made.outputs.get('CharmLimit')).toBe(0);
      expect(made.facts.passives.questRewards).toEqual({ taken: 9, of: 19 });
      expect(gaps.filter(({ kind }) => kind === 'passive')).toEqual([
        expect.objectContaining({
          what: '2 passives, by id: 22820, 64768',
          reason: 'they are taken and give nothing, PoB does not know the choice made there',
        }),
      ]);
    },
    ENGINE_MS,
  );

  it(
    'is named by what it gives when a change asks for one of two of the same name',
    async () => {
      const rows = await onEngine('pob2', async (ask) =>
        rowsFor(ask, xmlOf('p2-made-two-sets'), {
          open: [add(64_768)],
          mana: [
            add(64_768, {
              pick: { choice: 'Goddess of Justice: 30% increased Mana Recovery from Flasks' },
            }),
          ],
        }),
      );
      const [open, mana] = rows;
      expect(open?.row).toMatchObject({
        refused: {
          code: 'choice-needed',
          names: [
            'Goddess of Justice: 30% increased Life Recovery from Flasks',
            'Goddess of Justice: 30% increased Mana Recovery from Flasks',
          ],
        },
      });
      const held = mana?.told?.after.facts.passives.allocated.find(({ id }) => id === 64_768);
      expect(held?.lines).toEqual(['30% increased Mana Recovery from Flasks']);
    },
    ENGINE_MS,
  );
});

describe('the resistance penalty of an import', () => {
  it.each([
    [88, -60],
    [75, -60],
    // The game changes it at these area levels.
    [65, -60],
    [60, -50],
    [45, -30],
    [44, -20],
  ])(
    'of a level %i character is never below what the level has passed: %i',
    async (level, least) => {
      const penalty = await onEngine('pob2', async (ask) => {
        const made = poe2Character(await corpusPassives(ask));
        const { made: came } = await gapsIn(ask, 'poe2', {
          ...{ ...made, level, equipment: [], skills: [], jewels: [] },
        });
        return came.facts.config.input.get('resistancePenalty') ?? -60;
      });
      expect(penalty).toBe(least);
    },
    ENGINE_MS,
  );
});

describe('what an import cannot carry', () => {
  it(
    'is printed before the first number',
    async () => {
      const { made, gaps, prepared } = await onEngine('pob2', whole);
      const states = statesOf(prepared, made);
      const rows = importText({ gaps, states, missing: prepared.missing });

      expect(rows[0]).toMatch(/^The main skill was guessed and the config is Path of Building's/u);
      expect(rows.slice(1, 7)).toEqual([
        'Not in this import, GGG does not say it:',
        `- Config: the level came with it, the resistance penalty is an estimate by his level and his points, -20%: it is 0 to -60 by the level of the area he is in, not by his own, and other in a hideout, \`resistancePenalty\` sets it; 9 quest rewards came with his passives; all else stands at PoB's default, the enemy at the preset "Pinnacle" too`,
        '- Flasks and charms: all off, they give nothing: Thawing Charm, Lesser Life Flask',
        '- Main skill: PoB took the group with the most gems, Lightning Arrow',
        '- Weapon set of a skill: which one he chose is not known. These can run in both: Fireball. Both sets hold a weapon, and the numbers are of set 1: if he fights with the other one, make a `change`: {"kind":"weapon-sets","skill":"all","sets":[2]} puts every skill that can run there on set 2',
        `- Part, stage, minion: PoB's first of each, for the main skill part "Projectile"`,
      ]);
    },
    ENGINE_MS,
  );
});
