// @layer e2e. The gate's cargo wiring (S9 R47, AC68): the main vitest leg leaves the native tests to their own leg, the change list keeps both paths of a move and non-ASCII names and starts at the last full-green commit (TS-TEST-21), and the crate's include targets are found in this tree.
import { matchesGlob, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  dropRepo,
  git,
  plantHistory,
  put,
  runChild,
  writeRepo,
} from '../packages/config/testing/gate-fixture.ts';
import { loadScaledMs } from '../packages/config/testing/index.ts';
import { NATIVE_TESTS, nativeIncludes, REAL_DISK } from './cargo-legs.mjs';
import { cargoLegs, GREEN_RECORD, mainVitestArgs, mainVitestPick, select } from './gate.mjs';
import { OWN_LEG_PROJECTS } from './own-leg-tests.mjs';

const REPO = fileURLToPath(new URL('../', import.meta.url));
const VITEST = fileURLToPath(new URL('../node_modules/vitest/vitest.mjs', import.meta.url));
const TIMEOUT_MS = loadScaledMs(60_000);

describe('gate cargo wiring', () => {
  it('the main vitest leg leaves the native tests to their own leg and picks the readers of a touched backup fixture', () => {
    const native = [
      'apps/daemon/test/backup-exe.e2e.test.ts',
      'apps/daemon/test/backup-parity.e2e.test.ts',
      'apps/daemon/test/backup-job.e2e.test.ts',
    ];
    expect(mainVitestArgs()).toEqual([
      'run',
      ...['--project', '!own-legs'],
      ...['--project', '!native-tests'],
    ]);
    const kept = [{ f: 'packages/store/src/sqlite-version.test.ts', why: 'changed' }];
    const budget = ['apps/daemon/test/budget/start.budget.test.ts'];
    const picked = [...[...native, ...budget].map((f) => ({ f, why: 'changed' })), ...kept];
    expect(mainVitestPick(picked, ['apps/daemon/src/main.ts'])).toEqual(kept);
    expect(mainVitestPick(kept, ['packages\\contracts\\fixtures\\backup\\sqlite.json'])).toEqual([
      ...kept,
      { f: 'packages/contracts/src/backup/program-output.test.ts', why: 'reads a changed fixture' },
      { f: 'packages/workers/src/child-lines.test.ts', why: 'reads a changed fixture' },
      { f: 'apps/daemon/src/modules/backup/target.test.ts', why: 'reads a changed fixture' },
    ]);
    expect(mainVitestPick([], ['packages/contracts/fixtures/other.json'])).toEqual([]);
  });

  // Every other file lies in one other project: test-files-colocated.test.ts (TS-TEST-1). A config with no projects: gate.test.ts.
  it("this repo's own-leg projects hold the three budget files and the native tests, and no other", () => {
    const files = REAL_DISK.glob(REPO, ['apps/*/**/*.test.ts', 'packages/*/**/*.test.ts']);
    const held = Object.entries(OWN_LEG_PROJECTS).map(([name, globs]) => ({
      name,
      files: files.filter((file) => globs.some((glob) => matchesGlob(file, glob))),
    }));

    expect(held.map(({ name }) => name)).toEqual(['own-legs', 'native-tests']);
    expect(held[0]?.files).toHaveLength(3);
    expect(held[0]?.files.every((file) => file.endsWith('.budget.test.ts'))).toBe(true);
    expect(new Set(held[1]?.files)).toEqual(new Set(NATIVE_TESTS));
  });

  // Only vitest itself shows that `--project !<name>` leaves exactly those projects out.
  it(
    "vitest lists neither the budget nor the native project for the main run, and the native one for the full run's",
    { timeout: TIMEOUT_MS },
    async () => {
      const project = (name: string): string =>
        `{ test: { name: '${name}', include: ['${name}.test.mjs'] } }`;
      const root = writeRepo({
        'vitest.config.mjs': `export default { test: { projects: [${['main', 'own-legs', 'native-tests'].map(project).join(', ')}] } };\n`,
        'main.test.mjs': '',
        'own-legs.test.mjs': '',
        'native-tests.test.mjs': '',
      });
      const list = async (args: readonly string[]): Promise<ReadonlySet<string>> => {
        const r = await runChild(
          process.execPath,
          [VITEST, 'list', '--filesOnly', '--root', root, ...args.slice(1)],
          root,
        );
        expect(r.code, r.out).toBe(0);
        return new Set([...r.out.matchAll(/^\[([\w-]+)\]/gmu)].map((line) => line[1] ?? ''));
      };
      try {
        const [main, withNative] = await Promise.all([
          list(mainVitestArgs()),
          list(mainVitestArgs(['own-legs'])),
        ]);

        expect(main).toEqual(new Set(['main']));
        expect(withNative).toEqual(new Set(['main', 'native-tests']));
      } finally {
        dropRepo(root);
      }
    },
  );

  // Only git shows what its diff says of a move and of a name that is not ASCII, and which commits lie since the green one.
  it(
    'TS-TEST-21: the change list starts at the last full-green commit, never HEAD~1, with both paths of a move and unquoted names; an unknown or no record is a full run',
    { timeout: TIMEOUT_MS },
    async () => {
      const files = {
        'native/x.rs': 'fn x() {}\n',
        'native/ü.rs': 'fn u() {}\n',
        'docs/a.md': '# a\n',
      };
      const later = [
        { 'apps/a/red.ts': 'export const n = 1;\n' },
        { 'apps/a/top.ts': 'export const n = 1;\n' },
      ];
      const root = writeRepo({ ...files, ...later[0], ...later[1] });
      try {
        const [head = ''] = await plantHistory(
          root,
          [files, ...later].map((written) => ({ files: written })),
        );
        await git(root, ['reset', '-q']);
        await git(root, ['mv', 'native/x.rs', 'docs/x.rs']);
        put(root, 'native/ü.rs', 'fn u2() {}\n');
        put(root, 'native/é.rs', 'fn e() {}\n');

        put(root, `.git/${GREEN_RECORD}`, head);
        const sel = await select(root);
        put(root, `.git/${GREEN_RECORD}`, 'f'.repeat(40));
        const unknown = await select(root);
        dropRepo(join(root, '.git', GREEN_RECORD));
        const none = await select(root);

        expect([sel.base, sel.full]).toEqual([head, false]);
        expect(sel.touched).toHaveLength(6);
        expect(new Set(sel.touched)).toEqual(
          new Set([
            'apps/a/red.ts',
            'apps/a/top.ts',
            'docs/x.rs',
            'native/x.rs',
            'native/ü.rs',
            'native/é.rs',
          ]),
        );
        expect([unknown.base, unknown.full, none.base, none.full]).toEqual([
          undefined,
          true,
          undefined,
          true,
        ]);
      } finally {
        dropRepo(root);
      }
    },
  );

  // Only git shows whether the green base lies in HEAD's history.
  it(
    'over a green base with nothing of the crate touched the cargo legs and native-tests are SKIP (AC68); a base that is no ancestor leaves the pick unknown, so native-tests run (here FAIL: native/ has no Cargo.toml)',
    { timeout: TIMEOUT_MS },
    async () => {
      const files = { 'native/readme.md': '# n\n', 'docs/a.md': '# a\n' };
      const root = writeRepo(files);
      const statuses = async () => {
        const chosen = { ok: true as const, ms: 0, all: [], picked: [] };
        const legs = await cargoLegs(root, await select(root), { chosen, env: {} });
        return Object.fromEntries(legs.map((l) => [l.leg, l.status]));
      };
      const skipped = {
        'cargo-fmt': 'SKIP',
        'cargo-clippy': 'SKIP',
        'cargo-test': 'SKIP',
        'cargo-deny': 'SKIP',
      };
      try {
        const [head = ''] = await plantHistory(root, [{ files }]);
        await git(root, ['reset', '-q']);
        put(root, `.git/${GREEN_RECORD}`, head);
        const nothing = await statuses();
        put(root, 'docs/c.md', '# c\n');
        const ancestor = await statuses();
        await git(root, ['commit', '--amend', '-q', '-m', 'the green base is no ancestor now']);
        const diverged = await statuses();

        expect(nothing).toEqual({ ...skipped, 'native-tests': 'SKIP' });
        expect(ancestor).toEqual({ ...skipped, 'native-tests': 'SKIP' });
        expect(diverged).toEqual({ ...skipped, 'native-tests': 'FAIL' });
      } finally {
        dropRepo(root);
      }
    },
  );

  it("this tree's crate pulls in the backup contract and fixtures, and every target is found", () => {
    const found = nativeIncludes(REPO);
    expect(found.ok).toBe(true);
    expect(found.ok ? found.paths : []).toEqual(
      expect.arrayContaining([
        'packages/contracts/src/backup/program-output.ts',
        'packages/contracts/fixtures/backup/program-output.json',
        'packages/contracts/fixtures/backup/sqlite.json',
        'packages/contracts/fixtures/backup/target-cases.json',
      ]),
    );
  });
});
