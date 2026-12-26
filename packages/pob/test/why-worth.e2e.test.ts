// @layer e2e. S44 AC9, AC12: the worth of a source is the difference `try` answers without it, and what feeds the gem level is measured too.
import { loadScaledMs } from '@exile-workbench/config/testing';
import { describe, expect, it } from 'vitest';
import { valueOf } from '../src/answers/value.ts';
import type { Row } from '../src/measure/row.ts';
import { expectedOutputs } from './corpus.testkit.ts';
import { sharedPobs } from './pob.testkit.ts';
import { loaded, tried } from './rank.testkit.ts';
import { whyOf } from './why.testkit.ts';

const WORTH_MS = loadScaledMs(90_000);
const { withPob } = sharedPobs();

/** Both ends of the main damage in a row. */
const damageOf = ({ moved }: Row): Row['moved'][number] | undefined =>
  moved.find(({ name }) => name === 'CombinedDPS');

/** The slots the corpus emptied on each build. */
const MEASURED = {
  'p2-flameblast': ['Weapon 1', 'Ring 1', 'Jewel 7960', 'Jewel 21984'],
  'p1-vortex': ['Weapon 1', 'Body Armour', 'Amulet'],
} as const;

describe('a worth', () => {
  it.each(['p2-flameblast', 'p1-vortex'] as const)(
    'is the difference try answers for that change, %s',
    async (corpus) => {
      await withPob(async (pob) => {
        const id = await loaded(pob, corpus);
        const { data } = await whyOf(pob, { build_id: id, output: 'damage', wait_s: 50 });

        expect(data.worth).toHaveLength(8);
        const known: string[] = [];
        for (const { source, row } of data.worth) {
          const found = data.sources.find(({ name }) => name === source);
          const { row: again } = await tried(pob, id, found?.asked ?? []);
          expect(row.moved, source).toEqual(again.moved);
          // The same thing off, as the corpus measured it.
          for (const slot of MEASURED[corpus].filter((each) => each === found?.where)) {
            known.push(slot);
            expect(damageOf(row), source).toEqual({
              name: 'CombinedDPS',
              from: valueOf(expectedOutputs(corpus).get('CombinedDPS')),
              to: valueOf(expectedOutputs(corpus, `empty ${slot}`).get('CombinedDPS')),
            });
          }
        }
        expect(known).not.toEqual([]);
      });
    },
    WORTH_MS,
  );
});

describe('the amulet with four gem levels', () => {
  it(
    'feeds the level, has no part and is measured',
    async () => {
      await withPob(async (pob) => {
        const id = await loaded(pob, 'p2-flameblast');

        const { data } = await whyOf(pob, {
          ...{ build_id: id, output: 'damage', measure_top: 4, wait_s: 50 },
        });

        const amulet = data.sources.find(({ where }) => where === 'Amulet');
        expect(amulet?.feeds.map(({ amount }) => amount)).toEqual([4]);
        expect(amulet?.part).toBeNull();
        expect(data.worth.map(({ source }) => source)).toContain(amulet?.name);
      });
    },
    WORTH_MS,
  );
});
