// @layer e2e. S40 AC2 and the engine child on the PoE1 corpus: numbers, facts, changes, the stored save.
import { loadScaledMs } from '@exile-workbench/config/testing';
import { describe, it } from 'vitest';
import {
  compareBuilds,
  compareCases,
  compareStored,
  expectedOutputs,
  measuredOf,
  outputDifferences,
  plainBuilds,
  sharedEngine,
  withItem,
  xmlOf,
} from './corpus.testkit.ts';

const ENGINE_MS = loadScaledMs(90_000);
const withShared = sharedEngine('real');
/** Its engines make no change: they read what the others stored. */
const withReader = sharedEngine('real');

/** Each build with the number of its cases the engine has a change for. */
const CASES = [
  ['p1-dual-savior', 1],
  ['p1-vortex', 4],
  ['p1-cospri-coc', 2],
  ['p1-perforate', 1],
  ['p1-toxic-rain', 2],
  ['p1-rf-stages', 2],
  ['p1-spectre', 2],
  ['p1-ci-winter-orb', 1],
  ['p1-summoner-import', 1],
] as const;

// From PoB's own database of uniques, each line at another roll than the middle one.
const VENTORS_GAMBLE = `Rarity: UNIQUE
Ventor's Gamble
Gold Ring
Implicits: 1
{range:0.111111}+(6-15)% to Item Rarity
{range:0.9}+(0-60) to maximum Life
{range:0.25}+(-40-40)% to Item Rarity
{range:1}+(-25-50)% to Fire Resistance
{range:0}+(-25-50)% to Cold Resistance
{range:0.8}+(-25-50)% to Lightning Resistance`;

const MICRO_DISTILLERY = `Rarity: RARE
Corpus Strap
Micro-Distillery Belt
Implicits: 1
Can't use Flask in Fifth Slot`;

// Side by side, each case on an engine nobody else holds.
describe.concurrent('the PoE1 corpus', () => {
  it(
    'every output of every build equals its expected file',
    async ({ expect }) => {
      expect(CASES.map(([id]) => id)).toEqual(plainBuilds('pob1').map(({ id }) => id));
      expect(await compareBuilds(withShared, 'pob1')).toEqual({ builds: 9, wrong: [] });
    },
    ENGINE_MS,
  );

  it.for(CASES)(
    'every change of %s equals its corpus case, and its stored XML reads the same in another engine',
    { timeout: 2 * ENGINE_MS },
    async ([id, count], { expect }) => {
      const { stored, wrong } = await compareCases(withShared, id);

      expect(wrong).toEqual([]);
      expect(stored).toHaveLength(count);
      expect(await compareStored(withReader, 'pob1', stored)).toEqual([]);
    },
  );

  it(
    'a later skill of a group, a flask and the rolls of a unique stay in the save',
    async ({ expect }) => {
      const xml = withItem(xmlOf('p1-vortex'), { slot: 'Ring 1', text: VENTORS_GAMBLE });
      const changed = await withShared('pob1', async (ask) =>
        measuredOf(
          await ask({
            op: 'measure',
            xml,
            changes: [
              { kind: 'main-skill', group: 2, skill: 2 },
              { kind: 'flask', slot: 'Flask 3', on: 'off' },
            ],
          }),
        ),
      );
      const again = await withReader('pob1', async (ask) =>
        measuredOf(await ask({ op: 'measure', xml: changed.xml, changes: [] })),
      );
      const ring = again.facts.items.find((item) => item.slot === 'Ring 1');

      expect(again.facts.mainSkill).toMatchObject({ group: 2, name: 'Cold Snap', weaponSet: null });
      expect(again.facts.flasks.filter((flask) => !flask.on).map((flask) => flask.slot)).toEqual([
        'Flask 3',
      ]);
      expect(ring?.lines.map((line) => line.text)).toEqual([
        '+7% to Item Rarity',
        '+54 to maximum Life',
        '-20% to Item Rarity',
        '+50% to Fire Resistance',
        '-25% to Cold Resistance',
        '+35% to Lightning Resistance',
      ]);
      expect(outputDifferences(changed.outputs, again.outputs)).toEqual([]);
    },
    ENGINE_MS,
  );

  it(
    'a single tree by its id is the stage of the same four sets, a flask its belt forbids is not on, unknown passives are named',
    async ({ expect }) => {
      await withShared('pob1', async (ask) => {
        const tree = measuredOf(
          await ask({
            op: 'measure',
            xml: xmlOf('p1-toxic-rain'),
            changes: [{ kind: 'sets', tree: 1 }],
          }),
        );
        const belt = withItem(xmlOf('p1-vortex'), { slot: 'Belt', text: MICRO_DISTILLERY });
        const { items } = measuredOf(await ask({ op: 'measure', xml: belt, changes: [] })).facts;

        expect(
          outputDifferences(expectedOutputs('p1-toxic-rain', 'stage tree 1'), tree.outputs),
        ).toEqual([]);
        expect(items.filter((item) => item.use !== 'on')).toMatchObject([
          { slot: 'Flask 5', use: 'disabled', useCause: 'Corpus Strap' },
        ]);

        const { passives } = measuredOf(
          await ask({ op: 'measure', xml: xmlOf('p1-cospri-coc'), changes: [] }),
        ).facts;
        expect(passives.unknown).toEqual([65_552, 65_555, 65_561]);
        expect(passives.asked).toHaveLength(130);
        expect(passives.allocated).toHaveLength(120);
      });
    },
    ENGINE_MS,
  );
});
