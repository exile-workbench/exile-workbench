// @layer module. S16 R47, AC49: which changed files make a build stale, and the record a build writes from its modules, copies, program and manifests, over a planted repo.
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  dirtyPaths,
  dropRecord,
  inputsPlugin,
  isInput,
  parseRecord,
  RECORD_NAME,
  recordOf,
} from './build-inputs.mjs';

const RECORD = {
  revision: 'a',
  dirty: [],
  inputs: [
    'docs/grading',
    'packages/store/src/open.ts',
    'packages/store/src/wire.testing.ts',
    'scripts/fetch-node.mjs',
  ],
  unread: ['apps/browser-ext'],
} as const;

describe('isInput', () => {
  it.each([
    ['a bundled module', 'packages/store/src/open.ts'],
    ['a file added to a package the build reaches', 'packages/store/src/new.ts'],
    ['a config of such a package', 'packages/store/tsconfig.json'],
    ['a file under a copied docs folder', 'docs/grading/rule.md'],
    ['a bundled file named like a test helper', 'packages/store/src/wire.testing.ts'],
    ['a script the build program loads', 'scripts/fetch-node.mjs'],
    ['a patch', 'patches/apt/0001-x.patch'],
    ['a vendor pin', 'vendor/ee2'],
    ['the lockfile', 'pnpm-lock.yaml'],
    ['a folder nobody named', 'assets/new.bin'],
  ])('%s is an input', (_what, file) => {
    expect(isInput(file, RECORD)).toBe(true);
  });

  it.each([
    ['a spec', 'docs/specs/S16-launcher-m2.md'],
    ['a live script', 'scripts/live/land.ps1'],
    ['a script the build never loads', 'scripts/gate.mjs'],
    ['a test', 'packages/store/src/open.test.ts'],
    ['a fixture', 'packages/store/test/fixtures/a.json'],
    ['a readme', 'apps/overlay/README.md'],
    ['a package outside the closure', 'apps/browser-ext/src/background.ts'],
  ])('%s is none', (_what, file) => {
    expect(isInput(file, RECORD)).toBe(false);
  });
});

const manifest = (name: string, deps: readonly string[]): string =>
  JSON.stringify({
    name: `@exile-workbench/${name}`,
    dependencies: Object.fromEntries(deps.map((dep) => [`@exile-workbench/${dep}`, '*'])),
  });

const PLANTED = {
  'apps/daemon/package.json': manifest('daemon', ['store']),
  'apps/daemon/build.ts':
    "import '../../scripts/legs.mjs';\nspawn(join(root, 'scripts', 'fetch.mjs'));\n",
  'apps/daemon/hub/package.json': manifest('hub', ['ui']),
  'apps/ext/package.json': manifest('ext', ['store']),
  'packages/store/package.json': manifest('store', ['base']),
  'packages/base/package.json': manifest('base', []),
  'packages/ui/package.json': manifest('ui', []),
  'scripts/legs.mjs': "export * from './deep.mjs';\n",
  'scripts/deep.mjs': '',
  'scripts/fetch.mjs': '',
  'scripts/gate.mjs': '',
} as const;

describe('the record', () => {
  const planted = { root: '' };

  beforeAll(() => {
    planted.root = mkdtempSync(join(tmpdir(), 'ew-inputs-'));
    for (const [file, text] of Object.entries(PLANTED)) {
      mkdirSync(dirname(join(planted.root, file)), { recursive: true });
      writeFileSync(join(planted.root, file), text);
    }
  });
  afterAll(() => {
    rmSync(planted.root, { recursive: true, force: true });
  });

  it('names the modules, the copies and every script the program reaches, and as unread the packages no manifest reaches', () => {
    const { root } = planted;

    expect(
      recordOf({
        root,
        revision: 'abc-dirty',
        porcelain: ' M docs/a.md\n',
        program: 'apps/daemon/build.ts',
        packages: ['apps/daemon', 'apps/daemon/hub'],
        read: [
          join(root, 'packages', 'store', 'src', 'sheet.css?raw'),
          join(root, '.build', 'vendor', 'apt', 'main.ts'),
          join(root, 'node_modules', 'zod', 'index.js'),
          join(root, '..', 'elsewhere.ts'),
          'docs/grading',
        ],
      }),
    ).toEqual({
      revision: 'abc-dirty',
      dirty: ['docs/a.md'],
      unread: ['apps/ext'],
      inputs: [
        'apps/daemon/build.ts',
        'docs/grading',
        'packages/store/src/sheet.css',
        'scripts/deep.mjs',
        'scripts/fetch.mjs',
        'scripts/legs.mjs',
      ],
    });
  });

  it('reads both names of a rename and a quoted path from the status', () => {
    expect(dirtyPaths(' M a.ts\nR  b.ts -> c.ts\n?? "d e.ts"\n')).toEqual([
      'a.ts',
      'b.ts',
      'c.ts',
      'd e.ts',
    ]);
  });

  it('parses back what a build wrote, and a torn or foreign text as no record', () => {
    expect(parseRecord(JSON.stringify(RECORD))).toEqual(RECORD);
    expect(parseRecord('{"revision":"a"')).toBeNull();
    expect(parseRecord('{"revision":"a","dirty":[],"inputs":[1],"unread":[]}')).toBeNull();
  });

  it('a build drops the older record first, and one with none is no error', () => {
    const record = join(planted.root, RECORD_NAME);
    writeFileSync(record, JSON.stringify(RECORD));

    dropRecord(planted.root);
    dropRecord(planted.root);

    expect(existsSync(record)).toBe(false);
  });

  it('the plugin hands over every module file of the graph, no external and no virtual module', () => {
    const got: string[] = [];
    const files = [join(planted.root, 'a.ts'), join(planted.root, 'b.vue?vue&type=style')];

    inputsPlugin((ids) => got.push(...ids)).buildEnd.call({
      getModuleIds: () => ['node:fs', '\0virtual:helper', ...files].values(),
    });

    expect(got).toEqual(files);
  });
});
