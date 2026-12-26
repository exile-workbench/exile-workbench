// @layer e2e. S41 R1, R2, R4, R23, R33: the engine's `try`, `list` and `names` on a real PoB, with S40's kinds.
import { constants, getPriority } from 'node:os';
import { loadScaledMs } from '@exile-workbench/config/testing';
import { describe, expect, it } from 'vitest';
import {
  expectedOutputs,
  measuredOf,
  outputDifferences,
  sharedEngine,
  withRealEngine,
  xmlOf,
} from './corpus.testkit.ts';
import { brokenKinds, compareTries, noteOf, refusalOf, toldOf } from './try.testkit.ts';

const ENGINE_MS = loadScaledMs(60_000);
const withPlain = sharedEngine();
const withBroken = sharedEngine();

const TWO_SETS = 'p2-made-two-sets';
const boss = (value: string) => ({ kind: 'config', option: 'enemyIsBoss', value }) as const;

const containing = (text: string): unknown => expect.stringContaining(text);
const someLines = (): unknown => expect.any(Array);

describe('try', () => {
  it(
    'every PoE2 case of the kinds of S40 equals its corpus case, each from the corpus base',
    async () => {
      expect(await compareTries(withPlain, 'pob2')).toEqual({ cases: 14, wrong: [] });
    },
    2 * ENGINE_MS,
  );

  it(
    'loads once and rebuilds once, and an empty list moves nothing',
    async () => {
      await withBroken(
        'pob2',
        async (ask, askRaw) => {
          const xml = xmlOf(TWO_SETS);
          await noteOf(askRaw, 'counts');

          const { base, after, notes } = toldOf(await ask({ op: 'try', xml, changes: [] }));

          expect(await noteOf(askRaw, 'counts')).toBe('1 loads, 1 rebuilds');
          expect(outputDifferences(expectedOutputs(TWO_SETS), base.outputs)).toEqual([]);
          expect(after).toEqual(base);
          expect(notes.touched).toEqual([]);

          const changes = [boss('None'), { kind: 'flask', slot: 'Charm 1', on: 'off' }] as const;
          toldOf(await ask({ op: 'try', xml, changes }));
          expect(await noteOf(askRaw, 'counts')).toBe('1 loads, 1 rebuilds');
        },
        [brokenKinds()],
      );
    },
    ENGINE_MS,
  );

  it(
    'a refused change is an answer and leaves nothing behind for the next request',
    async () => {
      await withPlain('pob2', async (ask) => {
        const xml = xmlOf(TWO_SETS);

        const refused = refusalOf(
          await ask({ op: 'try', xml, changes: [boss('Uber'), boss('Nobody')] }),
        );

        expect(refused).toEqual({
          code: 'bad-arguments',
          message: 'the config option enemyIsBoss has no choice Nobody',
        });
        const { base } = toldOf(await ask({ op: 'try', xml, changes: [] }));
        expect(outputDifferences(expectedOutputs(TWO_SETS), base.outputs)).toEqual([]);
      });
    },
    ENGINE_MS,
  );

  it(
    'a change PoB silently drops is not applied, never a zero',
    async () => {
      await withBroken(
        'pob2',
        async (_, askRaw) => {
          const changes = [{ kind: 'drop', option: 'enemyIsBoss' }, boss('Uber')];

          expect(await askRaw({ op: 'try', xml: xmlOf(TWO_SETS), changes })).toEqual({
            ok: true,
            value: {
              refused: {
                code: 'not-applied',
                message: 'PoB did not keep the config option enemyIsBoss',
              },
            },
          });
        },
        [brokenKinds()],
      );
    },
    ENGINE_MS,
  );

  it(
    'PoB falling over in the middle of a change or in its rebuild costs the request, never a number',
    async () => {
      await withBroken(
        'pob2',
        async (ask, askRaw) => {
          const xml = xmlOf(TWO_SETS);
          const failed = (code: string, message: string) => ({
            ok: false,
            code,
            message: containing(message),
            printed: someLines(),
          });

          expect(await askRaw({ op: 'try', xml, changes: [{ kind: 'raise', word: 'ö' }] })).toEqual(
            failed('bug', 'PoB fell over ö'),
          );
          const { base } = toldOf(await ask({ op: 'try', xml, changes: [] }));
          expect(outputDifferences(expectedOutputs(TWO_SETS), base.outputs)).toEqual([]);

          // The engine is spent after these two: the one that asks ends it (S40 R6).
          expect(await askRaw({ op: 'try', xml, changes: [{ kind: 'break' }] })).toEqual(
            failed('refused-by-pob', "In 'OnFrame'"),
          );
        },
        [brokenKinds()],
      );
    },
    ENGINE_MS,
  );

  it(
    'the same option twice ends at the last value, each read back while it holds',
    async () => {
      await withBroken(
        'pob2',
        async (ask, askRaw) => {
          const xml = xmlOf(TWO_SETS);
          const afterOf = async (...values: readonly string[]) =>
            toldOf(await ask({ op: 'try', xml, changes: values.map(boss) })).after.outputs;
          const want = expectedOutputs(TWO_SETS, 'boss None');
          await noteOf(askRaw, 'counts');

          expect(outputDifferences(want, await afterOf('None', 'None'))).toEqual([]);
          expect(await noteOf(askRaw, 'counts')).toBe('1 loads, 2 rebuilds');
          expect(outputDifferences(want, await afterOf('Uber', 'None'))).toEqual([]);
        },
        [brokenKinds()],
      );
    },
    ENGINE_MS,
  );

  it(
    'a second change stands on the first, and is refused without it',
    async () => {
      await withPlain('pob2', async (ask) => {
        const campaign = { kind: 'stage', tree: 1, items: 1, skills: 1, config: 1 } as const;
        const maps = { kind: 'stage', tree: 2, items: 2, skills: 2, config: 2 } as const;
        const iceShot = { kind: 'main-skill', group: 1, skill: 2 } as const;
        const stages = xmlOf('p2-made-stages');
        const { xml } = measuredOf(await ask({ op: 'measure', xml: stages, changes: [campaign] }));

        expect(refusalOf(await ask({ op: 'try', xml, changes: [iceShot] }))).toEqual({
          code: 'unknown-skill',
          message: 'the skill group 1 has no active skill 2',
        });
        const { after, notes } = toldOf(await ask({ op: 'try', xml, changes: [maps, iceShot] }));
        expect(after.facts.mainSkill?.name).toBe('Ice Shot');
        expect(notes.touched).toEqual([
          { kind: 'set', list: 'tree' },
          { kind: 'set', list: 'items' },
          { kind: 'set', list: 'skills' },
          { kind: 'set', list: 'config' },
          { kind: 'group', position: 1 },
        ]);
      });
    },
    ENGINE_MS,
  );

  it(
    'a build saved on weapon set 2 starts there, and a change that leaves it reads as the corpus',
    async () => {
      await withPlain('pob2', async (ask) => {
        const skill = (group: number) => ({ kind: 'main-skill', group, skill: 1 }) as const;
        const { xml } = measuredOf(
          await ask({ op: 'measure', xml: xmlOf(TWO_SETS), changes: [skill(2)] }),
        );
        const onSet2 = expectedOutputs(TWO_SETS, 'main skill Whirling Slash on weapon set 2');

        const { base, after } = toldOf(
          await ask({ op: 'try', xml, changes: [skill(1), boss('None')] }),
        );

        expect(base.facts.mainSkill?.weaponSet).toBe(2);
        expect(outputDifferences(onSet2, base.outputs)).toEqual([]);
        expect(after.facts.mainSkill?.weaponSet).toBe(1);
        expect(outputDifferences(expectedOutputs(TWO_SETS, 'boss None'), after.outputs)).toEqual(
          [],
        );
      });
    },
    ENGINE_MS,
  );

  it(
    'forty rows leave the memory where it was, below normal priority',
    async () => {
      await withRealEngine(
        'pob2',
        async (ask, askRaw, engine) => {
          expect(getPriority(engine.pid())).toBe(constants.priority.PRIORITY_BELOW_NORMAL);
          const xml = xmlOf(TWO_SETS);
          const rows = async (count: number) => {
            for (let i = 0; i < count; i += 1) {
              toldOf(await ask({ op: 'try', xml, changes: [boss('None')] }));
            }
          };
          // The 20th and the 40th load collect, and the list is that load: its figure is what PoB holds on to,
          // 135 to 190 MB. With no collect it stood anywhere from 253 to 771 MB.
          const held = async () => {
            await rows(19);
            return Number(await noteOf(askRaw, 'heap'));
          };

          expect(await held()).toBeLessThan(220);
          expect(await held()).toBeLessThan(220);
          await rows(1);
          expect(engine.workingSetBytes()).toBeGreaterThan(100 * 1024 * 1024);
          expect(engine.workingSetBytes()).toBeLessThan(1.5 * 1024 * 1024 * 1024);
        },
        [brokenKinds()],
      );
    },
    2 * ENGINE_MS,
  );
});

describe('the notes of a try', () => {
  it(
    'name the lines PoB does not read, has no modifier for, or counts under a condition',
    async () => {
      await withBroken(
        'pob1',
        async (_, askRaw) => {
          const touched = [
            { kind: 'slot', slot: 'Weapon 1' },
            { kind: 'slot', slot: 'Body Armour' },
            { kind: 'passive', id: 22_088 },
            { kind: 'passive', id: 47_630 },
            { kind: 'passive', id: 47_630 },
            // Not allocated: nothing of it counts.
            { kind: 'passive', id: 6 },
          ];
          const answer = await askRaw({
            op: 'try',
            xml: xmlOf('p1-vortex'),
            changes: [{ kind: 'touch', touched }],
          });

          expect(answer).toMatchObject({
            value: {
              notes: {
                notRead: [
                  { of: 'Maelstrom Cry, Imbued Wand', line: '+6 Life gained on Kill' },
                  { of: 'Frigid Wake', line: containing('33% chance to Freeze nearby') },
                  { of: 'Frigid Wake', line: containing('Freeze nearby Chilled Non-Unique') },
                ],
                noModel: [
                  {
                    of: 'Gale Ward, Quilted Jacket',
                    line: 'Reflects 10 Physical Damage to Melee Attackers',
                  },
                ],
                conditions: [
                  {
                    of: 'Elemental Overload',
                    modifier: 'ElementalDamage',
                    condition: 'Crit In Past 8 Sec',
                    countsNow: false,
                  },
                  { of: 'Frigid Wake', condition: 'the enemy: Chilled', countsNow: true },
                ],
                path: null,
                touched: [...touched.slice(0, 4), touched[5]],
              },
            },
          });
        },
        [brokenKinds()],
      );
    },
    ENGINE_MS,
  );
});

describe('try in PoE1', () => {
  it(
    'every case of the kinds of S40 equals its corpus case, each from the corpus base',
    async () => {
      expect(await compareTries(withPlain, 'pob1')).toEqual({ cases: 16, wrong: [] });
    },
    3 * ENGINE_MS,
  );
});
