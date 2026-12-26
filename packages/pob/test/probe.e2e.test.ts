// @layer e2e. S40 R19: a probe loads the build once per row, the first row on the load the base was read from, and each row is its corpus case.
import { loadScaledMs } from '@exile-workbench/config/testing';
import { describe, expect, it } from 'vitest';
import { expectedOutputs, outputDifferences, withEngine, xmlOf } from './corpus.testkit.ts';
import { brokenKinds, noteOf } from './try.testkit.ts';

const ENGINE_MS = loadScaledMs(60_000);
const STAGES = 'p2-made-stages';

const CASES = [
  { id: 'buffOnslaught off', change: { kind: 'config', option: 'buffOnslaught', value: false } },
  { id: 'Flask 1 off', change: { kind: 'flask', slot: 'Flask 1', on: 'off' } },
  { id: 'stage Campaign', change: { kind: 'stage', tree: 1, items: 1, skills: 1, config: 1 } },
] as const;

describe('a probe', () => {
  it(
    'loads the build once per row, and once when it has none, and its text reaches nothing of Lua',
    async () => {
      await withEngine(
        'pob2',
        async (ask, askRaw) => {
          const names = ['Life'];
          const said: string[] = [];
          await noteOf(askRaw, 'counts');
          for (const rows of [0, 1, 3]) {
            const probes = CASES.slice(0, rows).map(({ change }) => [change]);
            const answer = await ask({ op: 'probe', xml: xmlOf(STAGES), probes, names });
            const read = answer.ok ? [{ ok: true, outputs: answer.value.base } as const] : [];
            const all = answer.ok ? [...read, ...answer.value.rows] : read;
            const lives = all.filter((row) => row.ok && row.outputs.has('Life')).length;
            const [loads = ''] = (await noteOf(askRaw, 'counts')).split(',');
            said.push(`${String(rows)} rows, ${loads}, ${String(lives)} lives`);
          }

          // One life of the base, one of each row.
          expect(said).toEqual([
            '0 rows, 1 loads, 1 lives',
            '1 rows, 1 loads, 2 lives',
            '3 rows, 3 loads, 4 lives',
          ]);
          // The request's text sees `math.huge` and nothing else of Lua.
          expect(await noteOf(askRaw, 'literals')).toBe(
            "attempt to call global 'tostring', attempt to call field 'floor', unknown request: inf",
          );
        },
        [brokenKinds()],
      );
    },
    ENGINE_MS,
  );

  it(
    'answers each row as its corpus case, first in its list or behind another',
    async () => {
      const names = [...expectedOutputs(STAGES).keys()];
      const orders = [...CASES.map((each) => [each]), CASES, CASES.toReversed()];
      const wrong = await withEngine('pob2', async (ask) => {
        const found: string[] = [];
        for (const order of orders) {
          const probes = order.map(({ change }) => [change]);
          const answer = await ask({ op: 'probe', xml: xmlOf(STAGES), probes, names });
          for (const [at, { id }] of order.entries()) {
            const row = answer.ok ? answer.value.rows[at] : undefined;
            const want = new Map(
              [...expectedOutputs(STAGES, id)].filter(([name]) => names.includes(name)),
            );
            const lines =
              row?.ok === true ? outputDifferences(want, row.outputs) : ['it was not measured'];
            found.push(...lines.map((line) => `${id}: ${line}`));
          }
        }
        return found;
      });

      expect(wrong).toEqual([]);
    },
    ENGINE_MS,
  );
});
