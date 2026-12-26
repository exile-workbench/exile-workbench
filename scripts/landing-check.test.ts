// @layer e2e. ADR-0008, TS-TEST-21: landing-check.mjs runs the tests a change reaches and the red files of the last
// full run, never moves the full-green record, and a wrong base or an empty choice is exit 2.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fileURLToPath } from 'node:url';
import { loadScaledMs } from '../packages/config/testing/index.ts';
import {
  cleanRepo,
  dropRepo,
  git,
  plantHistory,
  put,
  readBack,
  runChild,
  writeRepo,
} from '../packages/config/testing/gate-fixture.ts';
import { GREEN_RECORD, selectionOf, type Leg } from './gate.mjs';
import { batches, countedLegs, landing, machineFor, main } from './landing-check.mjs';
import type { FullRecord } from './landing/full-record.mjs';
import { readGraph } from './landing/read-graph.mjs';
import type { LoadedRepo } from './landing/repo.mjs';
import { chooseForLanding, pickedFor, resolveBase } from './landing/select.mjs';
import { skipLeg } from './landing/skips.mjs';
import { POB_WORKER_BYTES } from './lib/processors.mjs';

const CHECK = fileURLToPath(new URL('./landing-check.mjs', import.meta.url));
const A = 'apps/daemon/src/modules/a/index.ts';
const MAIN_TEST = 'apps/daemon/src/main.test.ts';
const OTHER = 'apps/daemon/src/other.test.ts';
const byText = (a: string, b: string): number => (a < b ? -1 : 1);

const changed = (...touched: readonly string[]) =>
  selectionOf({ recordPath: '', base: 'b', touched: [...touched], changed: [...touched] });
const choose = (red: readonly string[] = [], imports: readonly string[] = [MAIN_TEST]) => {
  const texts = {
    [A]: "export const a = 'b';\n",
    [MAIN_TEST]: "import { a } from './modules/a/index.ts';\n",
    [OTHER]: '',
  };
  const repo: LoadedRepo = {
    root: '.',
    files: Object.keys(texts),
    graph: readGraph({ texts: new Map(Object.entries(texts)), packages: new Map() }),
    text: () => '',
  };
  return pickedFor({ sel: changed(A), all: [MAIN_TEST, OTHER], imports, repo, red });
};

describe('the choice of a landing', () => {
  it('is the tests that import a change', () => {
    const { picked, main: files, fullWhy } = choose();

    expect(picked).toEqual([{ f: MAIN_TEST, why: 'imports a changed file' }]);
    expect(files).toEqual([MAIN_TEST]);
    expect(fullWhy).toBeUndefined();
  });

  it('takes the red files of the last full run with it, but no file main has since deleted', () => {
    expect(choose([OTHER, 'apps/daemon/src/deleted.test.ts']).picked).toEqual([
      { f: MAIN_TEST, why: 'imports a changed file' },
      { f: OTHER, why: 'red in the last full run' },
    ]);
  });

  it('an empty one, no listed test and a change of nothing throw: that is no pass', async () => {
    expect(() => choose([], [])).toThrow('1 changed files picked no test file');
    expect(() =>
      pickedFor({ ...choose(), all: [], imports: [], red: [], repo: chooseRepo() }),
    ).toThrow('vitest lists no test file');
    await expect(
      chooseForLanding('.', 'abc', { red: [], changes: async () => Promise.resolve(changed()) }),
    ).rejects.toThrow('nothing changed since abc');
  });
});

/** A repo of no file. */
function chooseRepo(): LoadedRepo {
  return {
    root: '.',
    files: [],
    graph: readGraph({ texts: new Map(), packages: new Map() }),
    text: () => '',
  };
}

describe('the verdict of a landing', () => {
  let said = '';
  beforeEach(() => {
    said = '';
    vi.spyOn(process.stdout, 'write').mockImplementation((text) => {
      said += String(text);
      return true;
    });
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });
  const lastLine = (): string | undefined => said.trimEnd().split('\n').at(-1);
  const leg = (name: string, status: Leg['status']): Leg => ({
    leg: name,
    status,
    ms: 1,
    detail: [],
  });
  const record: FullRecord = {
    finished: {
      commit: 'c'.repeat(40),
      startedAt: '2026-12-22T03:00:00.000Z',
      endedAt: '2026-12-22T03:20:00.000Z',
      verdict: 'red',
      redFiles: [OTHER],
      redLegs: ['vitest'],
    },
    attempt: undefined,
    known: undefined,
    red: [OTHER],
    problem: undefined,
  };
  const land = async (
    status: Leg['status'],
    { listOnly }: { readonly listOnly: boolean },
  ): Promise<number> =>
    landing('.', 'HEAD', {
      listOnly,
      record,
      parts: {
        choose: async (_root, _base, { red }) => Promise.resolve(choose(red)),
        checks: async () => Promise.resolve([leg('tsc', 'PASS')]),
        tests: async () => Promise.resolve([leg('vitest', status)]),
      },
    });

  it.each([
    { status: 'PASS', code: 0, verdict: 'landing: PASS' },
    { status: 'FAIL', code: 1, verdict: 'landing: FAIL' },
    { status: 'DID-NOT-RUN', code: 2, verdict: 'landing: DID NOT RUN' },
  ] as const)(
    'a test leg that is $status is exit $code, beside the red last full run',
    async (row) => {
      expect(await land(row.status, { listOnly: false })).toBe(row.code);
      expect(lastLine()).toBe(row.verdict);
      expect(said).toContain('1: red in the last full run');
      expect(said).toMatch(/landing: !!! the last full run is red/u);
    },
  );

  it('--list says the choice and is no pass', async () => {
    expect(await land('PASS', { listOnly: true })).toBe(2);
    expect(lastLine()).toBe('landing: DID NOT RUN (--list)');
    expect(said).toContain('1 changed files pick 2 of 2 test files');
    expect(said).not.toContain('PASS vitest');
  });

  it('no base did not run, by hand without the flag neither', async () => {
    expect(await main(['--before-install'])).toBe(2);
    expect(lastLine()).toBe('landing: DID NOT RUN');
    expect(said).toContain('--base <main');

    said = '';
    expect(await main(['--base', 'main'])).toBe(2);
    expect(said).toMatch(/^landing: DID NOT RUN.*pnpm t.*--before-install\n$/u);
  });
});

describe('the base of a landing', () => {
  // Only git shows which commits lie on main's own line and in HEAD's history.
  it('is a tip main had, below HEAD: no unknown commit, none of the branch, none ahead of it, and none merged into main though its history holds it', async () => {
    const roots = [writeRepo({}), writeRepo({}), writeRepo({})] as const;
    const [branched, behind, merged] = roots;
    const [base, change] = [{ files: { 'a.txt': 'a\n' } }, { files: { 'a.txt': 'b\n' } }];
    const side = { files: { 'b.txt': 'b\n' }, parents: [0] };
    try {
      const [onBranch, ahead, joined] = await Promise.all([
        plantHistory(branched, [base, change], { main: 0, head: 1 }),
        plantHistory(behind, [base, change], { main: 1, head: 0 }),
        plantHistory(merged, [base, side, { files: {}, parents: [0, 1] }]),
      ]);
      const answers = await Promise.allSettled([
        resolveBase(branched, 'main'),
        resolveBase(branched, 'nowhere'),
        resolveBase(branched, 'HEAD'),
        resolveBase(behind, 'main'),
        resolveBase(merged, joined[1] ?? ''),
      ]);

      expect(answers.map((a) => (a.status === 'fulfilled' ? a.value : String(a.reason)))).toEqual([
        onBranch[0],
        expect.stringContaining('--base nowhere is no commit'),
        expect.stringContaining("is not on main's first-parent line"),
        expect.stringContaining("is not in HEAD's history"),
        expect.stringContaining("is not on main's first-parent line"),
      ]);
      expect(ahead).toHaveLength(2);
    } finally {
      roots.forEach((root) => {
        dropRepo(root);
      });
    }
  });
});

describe('landing-check', () => {
  // Only the whole command shows that git's change, vitest's listing and its run meet: the picked file runs, the other one does not. The picked one
  // sees what every test of the run does: PoB answers itself, not what was kept of it.
  it(
    'a change runs the test that imports it, says no full run is known, passes and leaves the full-green record',
    { timeout: loadScaledMs(60_000) },
    async () => {
      // vitest writes its cache into the planted repo: ignored there as in this one.
      const files = {
        ...cleanRepo(),
        '.gitignore': 'node_modules/\n',
        [MAIN_TEST]:
          "// @layer unit.\nimport { started } from './main.ts';\n\ntest('starts', () => {\n  expect([started > 0, process.env['EW_POB_ENGINE']]).toEqual([true, 'real']);\n});\n",
        [OTHER]: "// @layer unit.\ntest('other', () => {\n  expect(1).toBe(2);\n});\n",
      };
      const root = writeRepo(files);
      try {
        await plantHistory(root, [{ files }]);
        await git(root, ['reset', '-q']);
        put(root, A, "export const a = 'b';\n");
        put(root, `.git/${GREEN_RECORD}`, 'older\n');

        const { code, out } = await runChild(
          process.execPath,
          [CHECK, '--before-install', '--root', root, '--base', 'main'],
          root,
        );

        expect(out.trimEnd().split('\n').at(-1), out).toBe('landing: PASS');
        expect(code).toBe(0);
        expect(out).toContain('1 changed files pick 1 of 2 test files');
        expect(out).toMatch(/^PASS vitest \d+$/mu);
        expect(out).toContain('!!! NO FULL RUN');
        expect(readBack(root, `.git/${GREEN_RECORD}`)).toBe('older\n');
      } finally {
        dropRepo(root);
      }
    },
  );
});

describe('the runs of a landing', () => {
  it('a skip with a reason is printed with it and passes, one that no line names did not run', () => {
    const known = [{ file: 'apps/overlay/sim/poe1-sim.e2e.test.ts', tests: 4 }];
    const ran = { legs: [], files: 1, failed: [] };
    const strange = 'apps/daemon/src/skipped.test.ts';

    expect(skipLeg([{ ...ran, skipped: 4, skips: known }])).toMatchObject({
      status: 'PASS',
      detail: ['4 tests skipped', expect.stringContaining('EW_SIM')],
    });
    expect(skipLeg([{ ...ran, skipped: 5, skips: known }]).status).toBe('DID-NOT-RUN');
    // The captures of the game (ADR-0009): skipped on a clean checkout, run where private/ holds them.
    const captures = [{ file: 'apps/daemon/test/vision-pictures.e2e.test.ts', tests: 1 }];
    expect(skipLeg([{ ...ran, skipped: 1, skips: captures }])).toMatchObject({
      status: 'PASS',
      detail: ['1 tests skipped', expect.stringContaining('private')],
    });
    expect(skipLeg([{ ...ran, skipped: 0, skips: [] }]).status).toBe('PASS');
    expect(skipLeg([{ ...ran, skipped: 1, skips: [{ file: strange, tests: 1 }] }])).toMatchObject({
      status: 'DID-NOT-RUN',
      detail: [
        '1 tests skipped',
        expect.stringContaining(`${strange}: 1 skipped, no reason is known for it`),
      ],
    });
  });

  it('the slow files of one folder are dealt over the runs, so none meets its time limit alone', () => {
    const e2e = Array.from({ length: 120 }, (_, i) => `apps/overlay/${String(i)}.e2e.test.ts`);
    const rest = Array.from({ length: 1380 }, (_, i) => `packages/a/${String(i)}.test.ts`);
    const shares = batches([...e2e, ...rest]).map((b) => b.filter((f) => e2e.includes(f)).length);

    expect(shares).toEqual([30, 30, 30, 30]);
    expect(batches(e2e)).toEqual([e2e]);
  });

  it.each([
    ['packages/pob/test/corpus-poe1.e2e.test.ts', { workerBytes: POB_WORKER_BYTES }],
    ['packages/pob/src/lines/proposal.test.ts', {}],
    ['apps/overlay/test/e2e/lock.e2e.test.ts', {}],
  ])('a run with %s counts a worker as %o', (file, machine) => {
    expect(machineFor(['packages/a/src/x.test.ts', file])).toEqual(machine);
  });

  it('a run that counted fewer files than it was given did not run, and a long choice is split', () => {
    const ran = { legs: [], files: 3, failed: [], skipped: 0, skips: [] };
    const files = Array.from(
      { length: 1000 },
      (_, i) => `packages/a/src/${String(i)}-${'x'.repeat(40)}.test.ts`,
    );

    expect(countedLegs(ran, 4).map((l) => l.status)).toEqual(['DID-NOT-RUN']);
    expect(countedLegs(ran, 3)).toEqual([]);
    expect(batches(files).flat().toSorted(byText)).toEqual(files.toSorted(byText));
    expect(Math.max(...batches(files).map((b) => b.join(' ').length))).toBeLessThan(32_000);
  });
});
