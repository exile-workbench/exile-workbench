// @layer module. ADR-0008: the unit files share a worker, every test file runs in exactly one project, and a file
// that leaves something behind for the next one in its worker is red by name.
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  dropRepo,
  put,
  readBack,
  runChild,
  writeRepo,
} from '../packages/config/testing/gate-fixture.ts';
import { loadScaledMs } from '../packages/config/testing/index.ts';
import {
  apartUnitFiles,
  ISOLATED_UNIT,
  repoFile,
  sharedUnitFiles,
  splitUnits,
} from './unit-files.mjs';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
// Vitest would read the line, written whole, as this file's own.
const PAGE_LINE = ['// @vitest', 'environment happy-dom'].join('-');
const VITEST = join(ROOT, 'node_modules', 'vitest', 'vitest.mjs');
const setup = (name: string): string =>
  JSON.stringify(join(ROOT, 'packages', 'config', 'testing', name));

it('a named file is known by the spelling on the disk, one that is not there or lies outside the repo is none', () => {
  const file = 'scripts/unit-files.test.ts';
  const at = repoFile(ROOT);

  expect(at(join(ROOT, file))).toBe(file);
  expect(at(join(ROOT, 'SCRIPTS/Unit-Files.test.ts'))).toBe(file);
  expect([at(join(ROOT, 'scripts/gone.test.ts')), at(process.execPath)]).toEqual([
    undefined,
    undefined,
  ]);
});

describe('the split of the test files', () => {
  let root = '';
  beforeEach(() => {
    root = writeRepo({
      'apps/a/one.test.ts': '// @layer unit. One.\n',
      'apps/a/two.test.ts': '// A line first.\n// @layer unit. Two.\n',
      'apps/a/module.test.ts': '// @layer module. Reads a file.\n',
      'apps/a/no-header.test.ts': "import { it } from 'vitest';\n// @layer unit\n",
      'apps/a/page.test.ts': `// @layer unit. A page.\n${PAGE_LINE}\n`,
      'apps/a/slow.budget.test.ts': '// @layer unit. Has a leg of its own.\n',
      'apps/hub/lone.test.ts': '// @layer unit. The Hub.\n',
    });
  });
  afterEach(() => {
    dropRepo(root);
  });

  it('a file shares a worker by its own unit header alone: no header, another layer, a page or a leg of its own keeps it apart', () => {
    expect(new Set(sharedUnitFiles(root, ['apps/**/*.test.ts']))).toEqual(
      new Set(['apps/a/one.test.ts', 'apps/a/two.test.ts', 'apps/hub/lone.test.ts']),
    );
  });

  it('beside the shared ones stand the unit files apart and every page, a module one too: never an e2e page, a file with a leg of its own, or the extension', () => {
    put(root, 'apps/browser-ext/page.test.ts', `// @layer unit. The extension.\n${PAGE_LINE}\n`);
    put(root, 'apps/a/form.test.ts', `// @layer module. A page.\n${PAGE_LINE}\n`);
    put(root, 'apps/a/real.e2e.test.ts', `// @layer e2e. A page.\n${PAGE_LINE}\n`);
    expect(new Set(apartUnitFiles(root, ['apps/**/*.test.ts']))).toEqual(
      new Set(['apps/a/form.test.ts', 'apps/a/page.test.ts']),
    );
  });

  it("each project gives its shared files to a twin with a plugin of its own, never another project's", () => {
    const made: object[] = [];
    const plugin = () => {
      made.push({});
      return { name: `plugin ${String(made.length)}` };
    };
    const projects = splitUnits(
      () => [
        {
          plugins: [plugin()],
          test: { name: 'app', include: ['apps/**/*.test.ts'], exclude: ['apps/hub/**'] },
        },
        { test: { name: 'hub', include: ['apps/hub/**/*.test.ts'] } },
        { test: { name: 'ext', include: ['ext/**/*.test.ts'] } },
      ],
      sharedUnitFiles(root, ['apps/**/*.test.ts']),
    );

    expect(
      projects.map(({ test }) => [test?.name, test?.include, test?.exclude, test?.isolate]),
    ).toEqual([
      [
        'app',
        ['apps/**/*.test.ts'],
        ['apps/hub/**', 'apps/a/{one.test.ts,two.test.ts}'],
        undefined,
      ],
      ['app-unit', ['apps/a/{one.test.ts,two.test.ts}'], ['apps/hub/**'], false],
      ['hub', ['apps/hub/**/*.test.ts'], ['apps/hub/lone.test.ts'], undefined],
      ['hub-unit', ['apps/hub/lone.test.ts'], undefined, false],
      ['ext', ['ext/**/*.test.ts'], undefined, undefined],
    ]);
    expect(projects[0]?.plugins).not.toEqual(projects[1]?.plugins);
  });

  it('every file kept apart by name is still a unit file that would share a worker', () => {
    const files = Object.keys(ISOLATED_UNIT);
    const copy = (file: string) => `copy/${file}`;
    for (const file of files) {
      put(root, copy(file), readBack(ROOT, file));
    }

    expect(files.length).toBeGreaterThan(0);
    expect(new Set(sharedUnitFiles(root, ['copy/**/*.test.ts']))).toEqual(new Set(files.map(copy)));
    expect(sharedUnitFiles(ROOT, files)).toEqual([]);
  });
});

const test = (name: string, body: string): string =>
  `// @layer unit.\nimport { count } from './shared.mjs';\nit('${name}', () => {\n${body}\n  expect(count()).toBeGreaterThan(0);\n});\n`;

describe('a shared worker', () => {
  it(
    'keeps the modules of the file before, names a file that leaves fake timers or a global behind, and holds each file to the unit-layer guard',
    { timeout: loadScaledMs(60_000) },
    async () => {
      const root = writeRepo({});
      try {
        put(root, 'shared.mjs', 'let n = 0;\nexport const count = () => (n += 1);\n');
        put(root, 'a-timers.test.mjs', test('timers', '  vi.useFakeTimers();'));
        put(root, 'b-global.test.mjs', test('global', '  globalThis.planted = 1;'));
        put(
          root,
          'c-count.test.mjs',
          test('counts', "  expect(count()).toBe(3);\n  vi.stubEnv('PLANTED', '1');"),
        );
        put(
          root,
          'd-guarded.test.mjs',
          test(
            'guarded',
            "  expect(process.env.PLANTED).toBe(undefined);\n  expect(() => setTimeout(() => {}, 1)).toThrow('unit-layer test touched');",
          ),
        );
        // The third file reads what the first two counted: they do share one worker. Named order: vitest's own puts the largest file first.
        put(
          root,
          'vitest.config.mjs',
          `class ByName { async sort(files) { return [...files].sort((a, b) => (a.moduleId < b.moduleId ? -1 : 1)); } async shard(files) { return files; } }\nexport default { test: { globals: true, isolate: false, maxWorkers: 1, sequence: { sequencer: ByName }, setupFiles: [${setup('unit-layer-guard.ts')}, ${setup('shared-worker-guard.ts')}] } };\n`,
        );
        const run = await runChild(process.execPath, [VITEST, 'run', '--root', root], root);

        expect(run.code, run.out).toBe(1);
        expect(run.out).toMatch(/FAIL {2}a-timers\.test\.mjs/u);
        expect(run.out).toContain('the next test file in this worker would find fake timers. Fix:');
        expect(run.out).toMatch(/FAIL {2}b-global\.test\.mjs/u);
        expect(run.out).toContain('would find the global planted. Fix:');
        expect(run.out).toMatch(/Test Files {2}2 failed \| 2 passed \(4\)/u);
      } finally {
        dropRepo(root);
      }
    },
  );
});
