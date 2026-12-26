// @layer e2e. S44 R1 to R5, AC3, AC27: the engine's `explain` on a real PoB of each game.
import { loadScaledMs } from '@exile-workbench/config/testing';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  expectedOutputs,
  measuredOf,
  outputDifferences,
  sharedEngine,
  xmlOf,
  type Vendor,
} from './corpus.testkit.ts';
import {
  afterOf,
  baseOf,
  checked,
  commonGroups,
  explained,
  groupIn,
  handGroups,
  minionGroups,
  sourcesIn,
  wrongIn,
  type Question,
  type Told,
} from './explain-request.testkit.ts';

const ENGINE_MS = loadScaledMs(60_000);
const withShared = sharedEngine();
const FLAMEBLAST = 'p2-flameblast';
const TWO_SETS = 'p2-made-two-sets';
const VORTEX = 'p1-vortex';
const POPUPS = [
  'Life',
  'Mana',
  'FireResist',
  'EnergyShield',
  'CritChance',
  'Speed',
  'Armour',
] as const;

describe('a quest reward on the tree', () => {
  it(
    'is a source of its own and no passive to take off',
    async () => {
      const spirit = { id: 'spirit', store: 'character', under: { set: 'none' } } as const;
      const told = await withShared('pob2', async (ask) =>
        explained(ask, {
          build: TWO_SETS,
          read: { groups: [{ ...spirit, type: 'BASE', names: ['Spirit'] }] },
        }),
      );
      const sources = groupIn(baseOf(told).read, 'spirit').lines.map(({ source }) => source);
      expect(sources).toContainEqual({ kind: 'quest', place: 'Gemrot Skull' });
      expect(sources.filter(({ kind }) => kind === 'passive')).toEqual([]);
    },
    ENGINE_MS,
  );
});

describe('a group read from PoB', () => {
  const told = new Map<string, Told>();
  const found = (name: string): Told => {
    const answer = told.get(name);
    if (answer === undefined) {
      throw new Error(`nobody asked ${name}`);
    }
    return answer;
  };

  // One engine a game answers every question before the first test reads one.
  const answerAll = async (
    vendor: Vendor,
    questions: Readonly<Record<string, Question>>,
  ): Promise<void> => {
    await withShared(vendor, async (ask) => {
      for (const [name, question] of Object.entries(questions)) {
        told.set(name, await explained(ask, question));
      }
    });
  };

  beforeAll(async () => {
    const character = { actor: 'character' } as const;
    const offHand = { set: 'off-hand', hit: 'any' } as const;
    await answerAll('pob2', {
      flameblast: { build: FLAMEBLAST, read: { groups: commonGroups(), breakdowns: POPUPS } },
      'two sets': {
        build: TWO_SETS,
        read: {
          groups: [
            ...handGroups(),
            { id: 'no hand', store: 'skill', under: offHand, type: 'INC', names: ['Speed'] },
            { id: 'no minion', store: 'minion', under: offHand, type: 'INC', names: ['Life'] },
          ],
          values: [
            { id: 'a hand', ...character, of: 'outputs', path: ['MainHand', 'CritChance'] },
            { id: 'a flag', ...character, of: 'skill-flags', path: ['attack'] },
            { id: 'a constant', ...character, of: 'constants', path: ['ResistFloor'] },
            { id: 'a piece', ...character, of: 'armour', path: ['Body Armour', 'Evasion'] },
            { id: 'a weapon', ...character, of: 'weapon-1', path: ['AttackRate'] },
            { id: 'no such value', ...character, of: 'outputs', path: ['Life', 'Deeper'] },
            { id: 'no minion', actor: 'minion', of: 'outputs', path: ['Life'] },
          ],
        },
      },
      'a change': {
        build: TWO_SETS,
        read: { groups: commonGroups() },
        changes: [{ kind: 'config', option: 'enemyIsBoss', value: 'None' }],
      },
      'a refused change': {
        build: TWO_SETS,
        read: { groups: commonGroups() },
        changes: [{ kind: 'config', option: 'enemyIsBoss', value: 'Nobody' }],
      },
    });
    await answerAll('pob1', {
      vortex: { build: VORTEX, read: { groups: commonGroups(), breakdowns: POPUPS } },
      perforate: {
        build: 'p1-perforate',
        read: {
          groups: handGroups(),
          values: [
            { id: 'skill', ...character, of: 'conversion', path: ['Physical', 'mult'] },
            { id: 'hand', ...character, of: 'conversion-main-hand', path: ['Physical', 'mult'] },
            { id: 'no hand', ...character, of: 'conversion-off-hand', path: ['Physical', 'mult'] },
          ],
        },
      },
      spectre: {
        build: 'p1-spectre',
        read: { groups: minionGroups(), breakdowns: ['Minion.Life'] },
        changes: [{ kind: 'main-skill', group: 2, skill: 1 }],
      },
    });
  }, 3 * ENGINE_MS);

  it("has lines that make PoB's total, a value held as digits in a text included", () => {
    const flameblast = baseOf(found('flameblast')).read;
    const reads = [
      checked(flameblast, commonGroups()),
      checked(baseOf(found('two sets')).read, handGroups()),
      checked(baseOf(found('vortex')).read, commonGroups()),
      checked(baseOf(found('perforate')).read, handGroups()),
      checked(afterOf(found('spectre')).read, minionGroups()),
    ];
    expect(reads.map(({ wrong }) => wrong)).toEqual([[], [], [], [], []]);
    // A check over empty groups would prove nothing.
    expect(Math.min(...reads.map(({ withLines }) => withLines))).toBeGreaterThan(30);

    // PoB keeps the 100 of this passive as a text and adds it up as a number.
    const converted = groupIn(flameblast, 'skill skill any BASE FireDamageConvertToChaos');
    expect(converted.total).toBe(100);
    expect(converted.lines).toMatchObject([{ value: 100, source: { id: 42_680 } }]);
  });

  it('is told as wrong when PoB has an infinite total and the lines make a finite one', () => {
    const life = groupIn(baseOf(found('flameblast')).read, 'character none BASE Life');
    expect(wrongIn(life, ['Life'])).toEqual([]);
    expect(wrongIn({ ...life, total: Infinity }, ['Life'])).toEqual([
      'character none BASE Life: expected Infinity, got 1222',
    ]);
  });

  it("has PoB's totals in the lists of its own window too, with the text above them", () => {
    const popups = [
      ...baseOf(found('flameblast')).read.breakdowns,
      ...baseOf(found('vortex')).read.breakdowns,
      ...afterOf(found('spectre')).read.breakdowns,
    ];

    expect(popups.map(({ name }) => name)).toEqual([...POPUPS, ...POPUPS, 'Minion.Life']);
    expect(popups.filter(({ groups }) => groups.length === 0)).toEqual([]);
    expect(
      popups.flatMap(({ groups }) =>
        groups.flatMap((group) =>
          wrongIn(group, [
            ...new Set(group.failed === null ? group.lines.map(({ modifier }) => modifier) : []),
          ]),
        ),
      ),
    ).toEqual([]);
    expect(popups.at(-1)?.text).toEqual([
      '20220 (base)',
      'x 1.99 (increased/reduced)',
      'x 0.90 (more/less)',
      '= 36214',
    ]);
  });

  it('names the source of each line as a person knows it', () => {
    const { read } = baseOf(found('flameblast'));
    expect(groupIn(read, 'character none INC MovementSpeed').lines).toMatchObject([
      { value: 15, source: { kind: 'typed', title: 'Default' } },
      { source: { kind: 'item', slots: ['Boots'], lines: ['20% increased Movement Speed'] } },
      { source: { kind: 'item', slots: ['Boots'], lines: ['35% increased Movement Speed'] } },
      { source: { kind: 'item', slots: ['Boots'], lines: ['20% increased Movement Speed'] } },
    ]);
    expect(
      groupIn(read, 'enemy skill not-critical BASE FireResist ElementalResist').lines,
    ).toMatchObject([{ value: 50, source: { kind: 'option', option: 'enemyFireResist' } }]);
    const granted = sourcesIn(read).filter((one) => one.kind === 'passive' && !one.allocated);
    expect(granted).toContainEqual({
      ...{ kind: 'passive', id: 32_976, name: 'Gem Enthusiast', allocated: false },
      givenBy: { slot: 'Amulet', anoint: 1 },
    });
    expect(granted).toContainEqual({
      ...{ kind: 'passive', id: 60_269, name: 'Roil', allocated: false },
      givenBy: { slot: 'Jewel 21984', anoint: null },
    });
  });

  it('says under what a line counts, and why another one gives nothing', () => {
    const { read } = baseOf(found('vortex'));
    const damage = groupIn(read, 'skill skill any MORE Damage ColdDamage ElementalDamage');
    expect(damage.lines[0]).toEqual({
      ...{ value: 29, modifier: 'Damage', depth: 1, digits: null, follows: [] },
      condition: 'the enemy: Chilled',
      source: {
        ...{ kind: 'gem', effect: 'SupportHypothermia', name: 'Hypothermia' },
        placed: { group: 5, place: 1, gem: 'Metadata/Items/Gems/SkillGemSupportHypothermia' },
      },
    });
    const speed = groupIn(read, 'character none INC MovementSpeed');
    expect(speed.lines.at(-1)?.source).toEqual({ kind: 'effect', name: 'Onslaught' });
    const reasons = [...damage.off, ...speed.off].map(({ reason }) => reason);
    expect(reasons).toContainEqual({ code: 'other-skills', types: ['ColdDot'] });
    expect(reasons).toContainEqual({ code: 'condition-off', condition: 'Maimed' });
    const [base] = groupIn(read, 'character none BASE Mana').lines;
    expect(base?.source).toEqual({ kind: 'character', of: 'Base' });
    expect(base?.follows).toEqual(['per Level']);
  });

  it('reads single values, and names what PoB does not hold', () => {
    const { read, outputs, facts } = baseOf(found('two sets'));
    const worn = facts.items.find(({ slot }) => slot === 'Weapon 1');
    expect(Object.fromEntries(read.values)).toEqual({
      'a hand': outputs.get('CritChance'),
      'a flag': true,
      'a constant': -200,
      'a piece': 974,
      'a weapon': worn?.weapon?.attacksPerSecond,
    });
    expect(read.groups.slice(-2)).toEqual([
      { id: 'no hand', type: 'INC', failed: 'the main skill does not use the off-hand' },
      { id: 'no minion', type: 'INC', failed: 'the main skill has no minion' },
    ]);
    expect([...baseOf(found('perforate')).read.values.keys()]).toEqual(['hand', 'skill']);
  });

  it('tells every line of a thing in use that PoB did not understand whole', () => {
    const poe2 = baseOf(found('flameblast')).read.notRead;
    const poe1 = baseOf(found('vortex')).read.notRead;
    expect([poe2.length, poe1.length]).toEqual([11, 15]);
    const ofGem = 'Limit 4 Fractured Mimics';
    expect(poe2).toContainEqual({ of: "Trickster's Shard", line: ofGem, rest: ofGem });
    expect(poe1).toContainEqual({
      ...{ of: 'Maelstrom Cry, Imbued Wand', line: '+6 Life gained on Kill' },
      rest: 'gained',
    });
    const ofPassive = 'Enemies Become Chilled as they Unfreeze';
    expect(poe1).toContainEqual({ of: 'Fingers of Frost', line: ofPassive, rest: ofPassive });
  });

  it('is read at both ends of a change, and a refused change is an answer', () => {
    const [base, after] = [baseOf(found('a change')), afterOf(found('a change'))];
    expect(outputDifferences(expectedOutputs(TWO_SETS), base.outputs)).toEqual([]);
    expect(outputDifferences(expectedOutputs(TWO_SETS, 'boss None'), after.outputs)).toEqual([]);
    expect(checked(after.read, commonGroups()).wrong).toEqual([]);
    const resist = 'enemy skill not-critical BASE FireResist ElementalResist';
    expect([base, after].map(({ read }) => groupIn(read, resist).total)).toEqual([50, 0]);
    expect(found('a refused change')).toEqual({
      refused: {
        code: 'bad-arguments',
        message: 'the config option enemyIsBoss has no choice Nobody',
      },
    });
  });
});

describe('an explain', () => {
  const readAndCompare = async (vendor: Vendor, build: string): Promise<void> => {
    await withShared(vendor, async (ask) => {
      // PoB saves the whole build after a change: its bytes show what a reading left behind.
      const changes = [{ kind: 'config', option: 'enemyIsBoss', value: 'None' }] as const;
      const save = async () => measuredOf(await ask({ op: 'measure', xml: xmlOf(build), changes }));
      const before = await save();

      const told = await explained(ask, {
        build,
        read: { groups: commonGroups(), breakdowns: POPUPS },
      });

      expect(baseOf(told).read.groups).toHaveLength(commonGroups().length);
      expect('notes' in told).toBe(false);
      expect(outputDifferences(expectedOutputs(build), baseOf(told).outputs)).toEqual([]);
      const now = await save();
      expect(now.xml).toBe(before.xml);
      expect(outputDifferences(before.outputs, now.outputs)).toEqual([]);
      expect(now.writesRefused).toBe(before.writesRefused);
    });
  };

  it(
    'moves no output, keeps the stored bytes and writes no file',
    async () => {
      // The shared engine of PoE1 is up already.
      await readAndCompare('pob1', VORTEX);
      await readAndCompare('pob2', FLAMEBLAST);
    },
    2 * ENGINE_MS,
  );
});
