// @layer unit. ADR-0008: the kept times order the files of all projects and never choose among them.
import { describe, expect, it } from 'vitest';
import { longestFirst, noneLost, type Kept, type Ordered } from './longest-first.ts';

type File = Ordered & { readonly name: string };

const file = (name: string): File => ({
  name,
  project: { config: { isolate: !name.includes('-unit/') } },
});

// vitest's own order: one project after another, so the longest files of the last one start last.
const BASE = [
  ...['overlay/window', 'overlay/short'],
  ...['overlay-unit/b', 'overlay-unit/a'],
  ...['pob/rank', 'pob/load'],
] as const;
const TIMES = {
  'overlay/window': 110,
  'overlay/short': 1,
  'overlay-unit/b': 500,
  'overlay-unit/a': 900,
  'pob/rank': 85,
  'pob/load': 20,
} as const;

/** The order by these times, the files of `red` failed at their last run. */
const order = (
  times: Readonly<Record<string, number>>,
  red: readonly string[] = [],
): readonly string[] => {
  const kept = new Map(
    Object.entries(times).map(([name, duration]): [string, Kept] => [
      name,
      { duration, failed: red.includes(name) },
    ]),
  );
  return longestFirst(BASE.map(file), ({ name }) => kept.get(name)).map(({ name }) => name);
};

describe('the order of the test files', () => {
  it('the longest first over all projects, then the files that share workers as vitest had them', () => {
    expect(order(TIMES)).toEqual([
      ...['overlay/window', 'pob/rank', 'pob/load', 'overlay/short'],
      ...['overlay-unit/b', 'overlay-unit/a'],
    ]);
  });

  it('no kept time of any file: the order stays as vitest made it', () => {
    expect(order({ 'gone/old': 999 })).toEqual(BASE);
  });

  it('a file with no time and a red one start first, and a time of a file that is gone adds none', () => {
    const stale = { 'gone/old': 999, 'overlay/window': 110, 'overlay/short': 1, 'pob/load': 20 };

    expect(order(stale, ['overlay/short'])).toEqual([
      ...['overlay/short', 'pob/rank', 'overlay/window', 'pob/load'],
      ...['overlay-unit/b', 'overlay-unit/a'],
    ]);
  });

  it.each([Number.NaN, -Infinity])(
    'a time of a broken file (%s) counts as none: that file starts first and the others keep their order',
    (broken) => {
      expect(order({ ...TIMES, 'pob/load': broken })).toEqual([
        ...['pob/load', 'overlay/window', 'pob/rank', 'overlay/short'],
        ...['overlay-unit/b', 'overlay-unit/a'],
      ]);
    },
  );

  it('an order that lost a file or holds one twice ends the run', () => {
    expect(noneLost(['a', 'b'], ['b', 'a'])).toEqual(['b', 'a']);
    expect(() => noneLost(['a', 'b'], ['a'])).toThrow('holds 1 of 2 files in 1 places');
    expect(() => noneLost(['a', 'b'], ['a', 'a'])).toThrow('holds 1 of 2 files in 2 places');
    expect(() => noneLost(['a', 'b'], ['a', 'b', 'b'])).toThrow('holds 2 of 2 files in 3 places');
  });
});
