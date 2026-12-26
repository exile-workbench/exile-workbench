// @layer unit. ADR-0008: the tests of the changed files themselves, one import away at most, and those that
// start a real program told apart.
import { describe, expect, it } from 'vitest';
import type { LoadedRepo } from './repo.mjs';
import { isReal, nearTests, treeTests, withinCap } from './near.mjs';
import { readGraph } from './read-graph.mjs';

const textsOf = (): Readonly<Record<string, string>> => ({
  'packages/a/src/x.ts': 'export const x = 1;\n',
  'packages/a/src/x.test.ts': "// @layer unit.\nimport { y } from './y.ts';\n",
  'packages/a/src/x.slow.test.ts': '// @layer e2e.\n',
  'packages/a/src/y.ts': "import { x } from './x.ts';\n",
  'packages/a/src/far.test.ts': "import { y } from './y.ts';\n",
  'packages/a/src/near.test.ts': "import { x } from './x.ts';\n",
  'packages/a/src/gone.test.ts': "import { old } from './old.ts';\n",
  'packages/a/src/page.e2e.test.ts': '// @layer module.\n',
  'packages/a/src/alone.ts': 'export const alone = 1;\n',
  'packages/config/fitness/judge.test.ts': '// @layer module.\n',
  'packages/config/fitness/cli.test.ts': '// @layer e2e.\n',
  'packages/config/fitness/boundaries.test.ts': '// @layer module.\n',
  'scripts/start.ps1': 'exit 0\n',
  'scripts/run.test.ts': "const script = 'scripts/start.ps1';\n",
  'apps/o/src/main/tray.cmd': 'exit 0\n',
  'scripts/folder.test.ts': "const folder = 'apps/o/src/main';\n",
});

const plantedRepo = (): LoadedRepo => {
  const texts = textsOf();
  return {
    root: 'C:/planted',
    files: Object.keys(texts),
    graph: readGraph({ texts: new Map(Object.entries(texts)), packages: new Map() }),
    text: (file) => texts[file] ?? '',
  };
};
const repo = plantedRepo();

describe('the tests of a change itself', () => {
  it('are the ones beside a changed source and those that import it, never one import further', () => {
    expect(nearTests(repo, ['packages/a/src/x.ts'])).toEqual([
      { f: 'packages/a/src/x.test.ts', why: 'beside packages/a/src/x.ts' },
      { f: 'packages/a/src/x.slow.test.ts', why: 'beside packages/a/src/x.ts' },
      { f: 'packages/a/src/near.test.ts', why: 'imports packages/a/src/x.ts' },
    ]);
  });

  it('hold a changed test, and no deleted one', () => {
    expect(nearTests(repo, ['packages/a/src/far.test.ts', 'packages/a/src/dead.test.ts'])).toEqual([
      { f: 'packages/a/src/far.test.ts', why: 'changed' },
    ]);
  });

  it('are those that still import a source which was renamed or deleted', () => {
    expect(nearTests(repo, ['packages/a/src/old.ts']).map(({ f }) => f)).toEqual([
      'packages/a/src/gone.test.ts',
    ]);
  });

  it('are those that write its path, not a folder above it, when nothing imports a changed file', () => {
    expect(nearTests(repo, ['scripts/start.ps1'])).toEqual([
      { f: 'scripts/run.test.ts', why: 'names scripts/start.ps1' },
    ]);
    expect(nearTests(repo, ['apps/o/src/main/tray.cmd'])).toEqual([]);
  });

  it('are none for a source without one', () => {
    expect(nearTests(repo, ['packages/a/src/alone.ts', 'docs/a.md'])).toEqual([]);
  });

  it.each([
    ['packages/a/src/x.slow.test.ts', true],
    ['packages/a/src/page.e2e.test.ts', true],
    ['apps/daemon/test/budget/start.budget.test.ts', true],
    ['packages/a/src/x.test.ts', false],
  ])('%s starts a real program: %s', (file, expected) => {
    expect(isReal(repo, file)).toBe(expected);
  });

  it('are joined by each one that judges the whole tree, but a slow one and one that starts a real program', () => {
    expect(treeTests(repo)).toEqual(['packages/config/fitness/judge.test.ts']);
  });

  it('past the cap lose only the ones that import a changed file', () => {
    const picked = [
      { f: 'a.test.ts', why: 'changed' },
      { f: 'b.test.ts', why: 'beside b.ts' },
      { f: 'c.test.ts', why: 'imports b.ts' },
    ];

    expect(withinCap(picked, 3)).toEqual({ kept: picked, wide: [] });
    expect(withinCap(picked, 2)).toEqual({ kept: picked.slice(0, 2), wide: picked.slice(2) });
  });
});
