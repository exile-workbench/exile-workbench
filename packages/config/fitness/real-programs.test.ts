// @layer module. TS-TEST-24: a test that starts a real program is written down with what only that program can show, read from the repo and planted files.
import { describe, expect, it } from 'vitest';
import { readLayer } from '../testing/budget-reporter.ts';
import { repoRoot } from './cruise.ts';
import { everyFile } from './local-modules.ts';
import { REAL_PROGRAMS, unlistedPrograms } from './real-programs.ts';

describe('fitness: a test that starts a real program says why (TS-TEST-24)', () => {
  it('every e2e test file of the repo stands in one group, and every listed one is there', () => {
    const tests = everyFile(repoRoot(), ['apps', 'packages', 'scripts']).filter(({ path }) =>
      path.endsWith('.test.ts'),
    );

    expect(unlistedPrograms(tests, REAL_PROGRAMS, readLayer)).toEqual([]);
  });

  it('a new e2e file, a group with no reason and a line whose file is gone are named', () => {
    const e2e = '// @layer e2e. It starts one.\n';
    const tests = [
      { path: 'a/new.test.ts', text: e2e },
      { path: 'a/listed.test.ts', text: e2e },
      { path: 'a/unit.test.ts', text: '// @layer unit. It starts none.\n' },
    ];
    const listed = [
      { program: 'one', shows: 'its window', files: ['a/listed.test.ts', 'a/gone.test.ts'] },
      { program: 'two', shows: ' ', files: [] },
    ];

    expect(
      unlistedPrograms(tests, listed, readLayer).map((line) => line.split('. Fix: ')[0]),
    ).toEqual([
      'TS-TEST-24: the group two says nothing of what only the real program shows',
      'TS-TEST-24: a/new.test.ts starts a real program',
      'TS-TEST-24: REAL_PROGRAMS lists a/gone.test.ts, which is no e2e test any more or stands there twice',
    ]);
    expect(unlistedPrograms(tests, listed, readLayer)[1]).toContain('write a unit test');
  });
});
