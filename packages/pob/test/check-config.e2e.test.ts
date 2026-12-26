// @layer e2e. S40 AC17, AC47, AC48: what `check-config` says the numbers are without an assumption, against PoB's own.
import { loadScaledMs } from '@exile-workbench/config/testing';
import { describe, expect, it } from 'vitest';
import { xmlOf } from './corpus.testkit.ts';
import {
  changeAgainstCorpus,
  checked,
  sharedPobs,
  toldOutputs,
  wrongTrial,
  type CheckedRow,
} from './pob.testkit.ts';

const POB_MS = loadScaledMs(60_000);
const shared = sharedPobs();
const STAGES = 'p2-made-stages';

describe('an assumption turned off', () => {
  it(
    'equals the corpus case',
    async () => {
      await shared.withPob(async (pob) => {
        const stages = await pob.made('load', { xml: xmlOf(STAGES) });
        const coc = await pob.made('load', { xml: xmlOf('p1-cospri-coc') });

        const [onslaught, shocked] = await checked(pob, stages, [
          'buffOnslaught',
          'conditionEnemyShocked',
        ]);
        const [crit] = await checked(pob, coc, ['conditionCritRecently']);

        expect(onslaught).toMatchObject({ name: 'buffOnslaught', state: 'no-source' });
        expect(wrongTrial(onslaught, toldOutputs(STAGES, 'buffOnslaught off'))).toEqual([]);
        expect(shocked).toMatchObject({ name: 'conditionEnemyShocked', state: 'source' });
        expect(wrongTrial(shocked, toldOutputs(STAGES, 'conditionEnemyShocked off'))).toEqual([]);
        expect(crit).toMatchObject({ name: 'conditionCritRecently' });
        expect(wrongTrial(crit, toldOutputs('p1-cospri-coc', 'conditionCritRecently off'))).toEqual(
          [],
        );
      });
    },
    POB_MS,
  );
});

describe('the order of assumptions', () => {
  it(
    'changes no number',
    async () => {
      await shared.withPob(async (pob) => {
        const id = await pob.made('load', { xml: xmlOf(STAGES) });
        const names = [
          'buffOnslaught',
          'enemyIsBoss',
          'conditionEnemyShocked',
          'Charm 1',
          'Flask 1',
        ] as const;
        const forward = await checked(pob, id, names);
        // One call each: the command itself always measures in its own order.
        const inOrder = async (order: readonly string[]): Promise<readonly CheckedRow[]> => {
          const rows: CheckedRow[] = [];
          for (const name of order) {
            rows.push(...(await checked(pob, id, [name])));
          }
          return rows.toSorted((a, b) => place(a) - place(b));
        };
        const place = ({ name }: CheckedRow): number => forward.findIndex((r) => r.name === name);

        expect(new Set(forward.map(({ name }) => name))).toEqual(new Set(names));
        expect(forward.flatMap(({ trials }) => trials.map(({ kind }) => kind))).toEqual(
          Array.from({ length: 8 }, () => 'measured'),
        );
        expect(await inOrder(names.toReversed())).toEqual(forward);
        expect(
          await inOrder([
            'Charm 1',
            'buffOnslaught',
            'Flask 1',
            'conditionEnemyShocked',
            'enemyIsBoss',
          ]),
        ).toEqual(forward);
      });
    },
    POB_MS,
  );
});

describe('a flask or charm', () => {
  it(
    'is measured off by its slot',
    async () => {
      await shared.withPob(async (pob) => {
        const id = await pob.made('load', { xml: xmlOf(STAGES) });
        const rows = await checked(pob, id, ['Flask 1', 'Charm 1']);

        for (const slot of ['Flask 1', 'Charm 1']) {
          const after = `${slot} off`;
          const row = rows.find(({ name }) => name === slot);
          expect(wrongTrial(row, toldOutputs(STAGES, after)), slot).toEqual([]);
          const changes = [{ kind: 'flask', slot, on: false }];
          const { wrong } = await changeAgainstCorpus(pob, id, { corpus: STAGES, after, changes });
          expect(wrong, slot).toEqual([]);
        }
      });
    },
    POB_MS,
  );
});
