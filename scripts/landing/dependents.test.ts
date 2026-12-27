// @layer unit. ADR-0008: whose types `pnpm t` checks beyond the changed files. What the graph cannot tell is checked, never skipped.
import { describe, expect, it } from 'vitest';
import { dependentsOf } from './dependents.mjs';
import { readGraph } from './read-graph.mjs';
import type { Workspace } from '../workspaces.mjs';

const packages = (): readonly Workspace[] => [
  { dir: 'apps/daemon', name: '@x/daemon', uses: ['@x/vision'] },
  { dir: 'apps/daemon/hub', name: '@x/hub', uses: ['@x/ui'] },
  { dir: 'packages/ui', name: '@x/ui', uses: [] },
  { dir: 'packages/vision', name: '@x/vision', uses: [] },
  { dir: 'packages/pob', name: '@x/pob', uses: [] },
  { dir: 'tools/corpus', name: '@x/corpus', uses: [] },
  { dir: 'tools/grade', name: '@x/grade', uses: ['@x/vision'] },
];
const projects = (): readonly string[] => [
  'apps/daemon/hub/tsconfig.json',
  'apps/daemon/tsconfig.json',
  'packages/pob/tsconfig.json',
  'packages/ui/tsconfig.json',
  'packages/vision/tsconfig.json',
  'tools/corpus/tsconfig.json',
  'tools/grade/tsconfig.json',
  'tsconfig.json',
];
const planted = () => {
  const texts = new Map([
    ['packages/pob/test/kit.testkit.ts', "import { c } from '../../../tools/corpus/src/c.ts';\n"],
    ['apps/daemon/build.ts', "import { step } from '../../scripts/step.mjs';\n"],
  ]);
  return {
    all: packages(),
    configs: projects(),
    graph: readGraph({ texts, packages: new Map() }),
  };
};
const of = (...touched: readonly string[]) => dependentsOf(planted(), touched);

describe('whose types a change can break', () => {
  it('the packages that depend on the changed one, each named, with its own projects and the root one', () => {
    expect(of('packages/vision/src/decide.ts')).toEqual({
      configs: [
        'apps/daemon/tsconfig.json',
        'packages/vision/tsconfig.json',
        'tools/grade/tsconfig.json',
        'tsconfig.json',
      ],
      untyped: [],
      line: 'touched: types of 2 dependents checked: apps/daemon, tools/grade',
    });
  });

  it('a package nested in the folder of another one is found by its own dependencies', () => {
    expect(of('packages/ui/src/button.ts').configs).toEqual([
      'apps/daemon/hub/tsconfig.json',
      'packages/ui/tsconfig.json',
      'tsconfig.json',
    ]);
  });

  it('a changed test or prose reaches nobody, and the line says so', () => {
    expect(of('packages/vision/src/decide.test.ts', 'packages/vision/README.md')).toEqual({
      configs: [],
      untyped: [],
      line: 'touched: types of 0 dependents checked: none',
    });
  });

  it.each([
    'packages/vision/src/rows.testkit.ts',
    'packages/vision/src/rows.testing.ts',
    'packages/vision/testing/index.ts',
    'packages/vision/fixtures/rows.json',
    'packages/vision/package.json',
    'packages/vision/src/deleted.ts',
  ])('%s is no test: the dependents are checked', (file) => {
    expect(of(file).configs).toContain('tools/grade/tsconfig.json');
  });

  it('an import by path counts where no manifest names it, of a package and of a script', () => {
    expect(of('tools/corpus/src/c.ts').line).toBe(
      'touched: types of 1 dependents checked: packages/pob',
    );
    expect(of('scripts/step.mjs')).toMatchObject({
      configs: ['apps/daemon/tsconfig.json', 'tsconfig.json'],
      line: 'touched: types of 1 dependents checked: apps/daemon',
    });
  });

  it('the packages that depend on one reached by a path import are checked too, those on one whose test alone reaches it are not', () => {
    const through = (importer: string) => {
      const text = "import { c } from '../../../tools/corpus/src/c.ts';\n";
      const graph = readGraph({ texts: new Map([[importer, text]]), packages: new Map() });
      const mcp = { dir: 'apps/mcp', name: '@x/mcp', uses: ['@x/pob'] };
      return dependentsOf({ ...planted(), all: [...packages(), mcp], graph }, [
        'tools/corpus/src/c.ts',
      ]).line;
    };

    expect(through('packages/pob/src/kit.ts')).toBe(
      'touched: types of 2 dependents checked: packages/pob, apps/mcp',
    );
    expect(through('packages/pob/src/kit.test.ts')).toBe(
      'touched: types of 1 dependents checked: packages/pob',
    );
  });

  it.each([
    { what: 'a dependent', also: [] },
    { what: 'a dependent that is in the change itself', also: ['tools/grade/package.json'] },
  ])('$what without a tsconfig.json is handed over by name', ({ also }) => {
    const configs = projects().filter((c) => !c.startsWith('tools/grade/'));
    const touched = ['packages/vision/src/decide.ts', ...also];

    expect(dependentsOf({ ...planted(), configs }, touched).untyped).toEqual(['tools/grade']);
  });
});

describe('a change that is checked in every project, with the reason', () => {
  it.each([
    { file: 'tsconfig.json', why: "tsconfig.json is everyone's" },
    { file: 'pnpm-workspace.yaml', why: "pnpm-workspace.yaml is everyone's" },
    {
      file: 'packages/config/tsconfig/base.json',
      why: "packages/config/tsconfig/base.json is everyone's",
    },
    { file: 'packages/gone/src/x.ts', why: 'packages/gone/src/x.ts is in no package' },
  ])('$file', ({ file, why }) => {
    expect(of(file)).toEqual({
      configs: projects(),
      untyped: [],
      line: `touched: types of all 8 tsconfig.json files checked: ${why}`,
    });
  });

  it('a graph with no package in it is no "nobody depends on it"', () => {
    expect(dependentsOf({ ...planted(), all: [] }, ['packages/vision/src/decide.ts'])).toEqual({
      configs: projects(),
      untyped: [],
      line: 'touched: types of all 8 tsconfig.json files checked: packages/vision/src/decide.ts is in no package',
    });
  });
});
