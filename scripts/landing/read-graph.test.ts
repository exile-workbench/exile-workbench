// @layer unit. ADR-0008: a file a source reads by its path reaches the tests behind that source, in any
// case and with no file on disk (a deleted or renamed one), and an import for types alone reaches none.
import { describe, expect, it } from 'vitest';
import { isTypesOnly, reach, readGraph, treeScanners } from './read-graph.mjs';

const graphOf = (texts: Readonly<Record<string, string>>) =>
  readGraph({
    texts: new Map(Object.entries(texts)),
    packages: new Map([
      [
        '@exile-workbench/a',
        { folder: 'packages/a', exports: new Map([['./tool', './src/tool.ts']]) },
      ],
    ]),
  });

const testsOf = (graph: ReturnType<typeof graphOf>, ...changed: readonly string[]): string[] =>
  [...reach(graph, changed).values()]
    .filter((at) => at.file.endsWith('.test.ts'))
    .map((at) => `${at.read ? 'read' : 'import'} ${at.file}`);

describe('the read graph', () => {
  it.each([
    ['a joined path', `join(root, 'packages', 'a', 'fixtures', 'x.json')`],
    ['a repo path', `readFixture('packages/a/fixtures/x.json')`],
    ['a path relative to the test', `new URL('../fixtures/x.json', import.meta.url)`],
    ['a folder above it', `readdirSync(join(root, 'packages', 'a', 'fixtures'))`],
    ['a template', 'readFixture(`packages/a/fixtures/${name}.json`)'],
    ['a name inside a template hole', "`import ${url('../fixtures/x.json')}`"],
    [
      'a folder beside the test',
      `import.meta.url; cpSync(new URL('../fixtures', import.meta.url), to)`,
    ],
    ['a pointer into it', `const LIST = 'packages/a/fixtures/x.json#/body';`],
  ])('%s selects the test that reads the file', (_what, source) => {
    const graph = graphOf({ 'packages/a/src/x.test.ts': source });

    expect(testsOf(graph, 'packages/a/fixtures/x.json')).toEqual(['read packages/a/src/x.test.ts']);
    expect(testsOf(graph, 'Packages/A/fixtures/X.json')).toEqual(['read packages/a/src/x.test.ts']);
    expect(testsOf(graph, 'packages/b/other/y.txt')).toEqual([]);
  });

  it("a template's end must match too: another file of the folder is not read", () => {
    const graph = graphOf({
      'packages/a/testing/schema.test.ts':
        'new URL(`../../b/src/${module}/migrations`, import.meta.url)',
    });

    expect(testsOf(graph, 'packages/b/src/trade/migrations/1.sql')).toEqual([
      'read packages/a/testing/schema.test.ts',
    ]);
    expect(testsOf(graph, 'packages/b/src/trade/index.ts')).toEqual([]);
  });

  it.each([
    ['joined onto its own folder', "const STUB = join(import.meta.dirname, 'stub-ext');"],
    ['as a URL beside it', "const STUB = new URL('stub-ext', import.meta.url);"],
  ])('a folder beside the test, one bare name %s, is read', (_how, source) => {
    const graph = graphOf({ 'packages/a/test/probe/x.test.ts': source });

    expect(testsOf(graph, 'packages/a/test/probe/stub-ext/manifest.json')).toEqual([
      'read packages/a/test/probe/x.test.ts',
    ]);
    expect(testsOf(graph, 'packages/a/test/other/stub-ext/manifest.json')).toEqual([]);
  });

  it('a folder above the test handed to a scanner of another file is read, the repo root and a loose .. are not', () => {
    const graph = graphOf({
      'packages/a/src/watch/scan.test.ts':
        "const SRC = fileURLToPath(new URL('..', import.meta.url)); scanStoreSource(SRC);",
      'packages/a/src/root.test.ts':
        "loadRepo(fileURLToPath(new URL('../../../', import.meta.url)));",
      'packages/a/src/loose.test.ts': "expect(path.startsWith('..')).toBe(false);",
    });

    expect(testsOf(graph, 'packages/a/src/agent/characters.ts')).toEqual([
      'read packages/a/src/watch/scan.test.ts',
    ]);
  });

  it('a script a helper starts, and a module that script imports, reach the tests that import the helper', () => {
    const graph = graphOf({
      'scripts/lib.mjs': 'export const x = 1;',
      'scripts/run.mjs': "import { x } from './lib.mjs';",
      'packages/a/src/tool.ts': "spawn(node, [join(root, 'scripts', 'run.mjs')]);",
      'packages/b/src/b.test.ts': "import { tool } from '@exile-workbench/a/tool';",
    });

    expect(testsOf(graph, 'scripts/lib.mjs')).toEqual(['read packages/b/src/b.test.ts']);
    expect(testsOf(graph, 'packages/a/src/tool.ts')).toEqual(['import packages/b/src/b.test.ts']);
  });

  it('a path in a comment and an import for types alone reach no test, and the types are known as such', () => {
    const graph = graphOf({
      'packages/a/src/x.test.ts': [
        "// reads 'packages/a/fixtures/x.json'",
        "import type { T } from './types.ts';",
      ].join('\n'),
    });

    expect(testsOf(graph, 'packages/a/fixtures/x.json', 'packages/a/src/types.ts')).toEqual([]);
    expect(isTypesOnly(graph, 'packages/a/src/types.ts')).toBe(true);
    expect(isTypesOnly(graph, 'packages/a/fixtures/x.json')).toBe(false);
  });

  it('a test that lists folders from the root down is a scanner, one that only steps through the root is not', () => {
    const graph = graphOf({
      'packages/a/src/scan.test.ts':
        "walk(join(import.meta.dirname, '..', '..', '..')); readdirSync(dir);",
      'packages/a/src/step.test.ts': "join(import.meta.dirname, '..', '..', '..');",
    });

    expect(treeScanners(graph)).toEqual(['packages/a/src/scan.test.ts']);
  });
});
