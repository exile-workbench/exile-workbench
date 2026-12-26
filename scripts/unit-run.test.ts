// @layer unit. ADR-0008: `pnpm test:unit` runs the unit files that share workers and those that share none, and says what each gave.
import { describe, expect, it } from 'vitest';
import type { Run } from './gate.mjs';
import { unitRun } from './unit-run.mjs';

const ran = (code: number): Run => ({
  ...{ code, signal: null, error: undefined, stdout: 'out', stderr: '' },
});

const runOf = async (codes: readonly number[], apart = ['a/page.test.ts']) => {
  const seen: (readonly string[])[] = [];
  const code = await unitRun({
    ...{ apart, args: ['--maxWorkers=2'], say: () => undefined },
    vitest: async (args) => {
      seen.push(args);
      return Promise.resolve(ran(codes[seen.length - 1] ?? 0));
    },
  });
  return { code, seen };
};

describe('every unit test by hand', () => {
  it('runs the shared projects, then the files apart by name, each with the given arguments', async () => {
    const { code, seen } = await runOf([0, 0]);
    expect(code).toBe(0);
    expect(seen[0]).toContain('hub-vue-unit');
    expect(seen[1]).toEqual(['run', 'a/page.test.ts', '--maxWorkers=2']);
  });

  it('a red run of either is 1 and one that did not end is 2, the other one run all the same', async () => {
    expect(await runOf([1, 0])).toMatchObject({ code: 1, seen: { length: 2 } });
    expect((await runOf([0, 1])).code).toBe(1);
    expect((await runOf([134, 1])).code).toBe(2);
    // No file apart is a search gone blind, never a pass.
    expect((await runOf([0], [])).code).toBe(2);
  });
});
