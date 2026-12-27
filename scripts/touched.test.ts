// @layer e2e. ADR-0008: `pnpm t` runs the tests of the changed files alone, leaves the ones that start a real
// program, names a file without a test, and a run that did not happen is never green.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fileURLToPath } from 'node:url';
import { loadScaledMs } from '../packages/config/testing/index.ts';
import {
  cleanRepo,
  dropRepo,
  git,
  legLine,
  plantHistory,
  put,
  runChild,
  writeRepo,
  type Files,
  type Run,
} from '../packages/config/testing/gate-fixture.ts';
import { changedTypes, selectionOf, type Leg } from './gate.mjs';
import { readGraph } from './landing/read-graph.mjs';
import type { LoadedRepo } from './landing/repo.mjs';
import { bareFiles, caseEnd, explained, main, planOf, untested } from './touched.mjs';

const TOUCHED = fileURLToPath(new URL('./touched.mjs', import.meta.url));
const B = 'apps/daemon/src/b.ts';
const LIGHT = 'apps/daemon/src/b.test.ts';
const REAL = 'apps/daemon/src/b.e2e.test.ts';
const ALONE = 'apps/daemon/src/alone.ts';
const testOf = (name: string, expected: number): string =>
  `\ntest('${name}', () => {\n  expect(b).toBe(${String(expected)});\n});\n`;
const JUDGE = 'packages/config/fitness/judge.test.ts';
const planted = (): Files => ({
  [B]: 'export const b = 1;\n',
  [LIGHT]: `// @layer unit.\nimport { b } from './b.ts';\n${testOf('light', 1)}`,
  [REAL]: `// @layer e2e.\nimport { b } from './b.ts';\n${testOf('real (one)', 1)}${testOf('other', 2)}`,
  [ALONE]: 'export const alone = 1;\n',
  'packages/config/knip.json':
    '{ "entry": ["apps/daemon/src/{main,alone}.ts", "**/*.test.ts"], "project": ["apps/**/*.ts"], "ignore": ["vitest.config.ts"] }\n',
});

const repoOf = (texts: Files): LoadedRepo => ({
  root: '.',
  files: Object.keys(texts),
  graph: readGraph({ texts: new Map(Object.entries(texts)), packages: new Map() }),
  text: (file) => texts[file] ?? '',
});
const change = (touched: readonly string[], deleted: readonly string[] = []) =>
  selectionOf({
    recordPath: '',
    base: 'b',
    touched: [...touched, ...deleted],
    changed: [...touched],
  });
const plan = (...touched: readonly string[]) => planOf(repoOf(planted()), change(touched), 'abc');
const said = (legs: readonly Leg[]) => legs.map((l) => [l.status, ...l.detail]);

describe('what a change runs', () => {
  it('the light tests of a changed file, and the real one named with the command for one case of it', () => {
    const { files, lines } = plan(B);

    expect(files).toEqual([LIGHT]);
    expect(lines).toEqual([
      expect.stringContaining('1 files changed since abc, 1 test files run, about 1 more wait'),
      `  1: beside ${B}`,
      `      ${LIGHT}`,
      `touched: left to the run before the install: ${REAL}`,
      `touched: one case of one of them: pnpm t --real ${REAL} -t "<case>"`,
    ]);
  });

  it('a change in a real test alone did not run, one of docs alone is a skip that says so, no change at all throws', () => {
    expect(said(plan(REAL).none)).toEqual([
      ['DID-NOT-RUN', 'every test of it is left to the run before the install'],
    ]);
    expect(said(plan('docs/a.md').none)).toEqual([['SKIP', 'no code file changed']]);
    expect(said(plan(ALONE).none)).toEqual([['SKIP', 'no test is near this change']]);
    expect(() => plan()).toThrow(
      'nothing changed since abc. The whole unit set: pnpm test:unit. The whole lint: pnpm lint',
    );
  });

  it('the tests that judge the whole tree, after its own ones and for a change of docs too, and they stand in for none of them', () => {
    const repo = repoOf({ ...planted(), [JUDGE]: '// @layer module.\n' });
    const of = (file: string) => planOf(repo, change([file]), 'abc');

    expect(of(B).files).toEqual([LIGHT, JUDGE]);
    expect(of(B).lines).toContain('touched: 1 of them judge the whole tree');
    expect(of(JUDGE).files).toEqual([JUDGE]);
    expect(of('docs/a.md').files).toEqual([JUDGE]);
    expect(said(of('docs/a.md').none)).toEqual([['SKIP', 'no code file changed']]);
    expect(said(of(REAL).none)).toEqual([
      ['DID-NOT-RUN', 'every test of it is left to the run before the install'],
    ]);
  });

  it('each code file without a test is named, beside a tested one too: a warning for an old file, red for a new one', () => {
    const fresh = 'apps/daemon/src/fresh.ts';
    const repo = repoOf({ ...planted(), [fresh]: 'export const fresh = 1;\n' });
    const sel = change([B, ALONE, fresh, 'docs/a.md']);

    expect(bareFiles(repo, sel)).toEqual([ALONE, fresh]);
    expect(said(untested([ALONE, fresh], sel, [ALONE]))).toEqual([
      [
        'FAIL',
        `${fresh} is new and has no test. Fix: add one beside it`,
        `${ALONE} has no test of its own, as before`,
      ],
    ]);
    expect(said(untested([ALONE], sel, [ALONE]))).toEqual([
      ['WARN', `${ALONE} has no test of its own, as before`],
    ]);
    expect(untested([], sel, [])).toEqual([]);
  });

  it('a file whose test this change deleted is red, touched itself or not', () => {
    const left = { [B]: 'export const b = 1;\n' };
    const sel = change([], [LIGHT]);
    const bare = bareFiles(repoOf(left), sel);

    expect(bare).toEqual([B]);
    expect(said(untested(bare, sel, [B]))).toEqual([
      ['FAIL', `${B} lost its test. Fix: put one beside it`],
    ]);
  });
});

describe('what a red run means', () => {
  const NONE = `touched: no case ran in ${REAL}`;
  const red = (...detail: readonly string[]): Leg => ({
    leg: 'vitest',
    status: 'FAIL',
    ms: 1,
    detail: ['timeouts x1', ...detail],
  });
  const missing = ['vendor/apt', 'vendor/pob1'] as const;
  const FIX = 'vendor/pob1 is not here. Fix: git submodule update --init vendor/pob1';

  it('failures that each name a submodule which is not here did not run, with the fix', () => {
    const waits = String.raw`FAIL a.test.ts (error: ENOENT D:\src\vendor\pob1\src)`;

    expect(explained(missing, red(waits))).toMatchObject({
      status: 'DID-NOT-RUN',
      detail: [waits, FIX],
    });
  });

  it('a failure that names none stays red, and so does a leg with every submodule here', () => {
    const waits = 'FAIL a.test.ts (error: vendor/pob1 is empty)';
    const defect = 'FAIL b.test.ts (assertion: 1 to be 2)';

    expect(explained(missing, red(waits, defect))).toMatchObject({
      status: 'FAIL',
      detail: ['timeouts x1', waits, defect, FIX],
    });
    expect(explained([], red(waits))).toEqual(red(waits));
  });

  it.each([
    { what: 'one passed case', code: 0, tests: '1 passed | 1 skipped (2)', exit: 0, says: [] },
    { what: 'one failed case', code: 1, tests: '1 failed | 1 skipped (2)', exit: 1, says: [] },
    { what: 'a name no case has', code: 0, tests: '2 skipped (2)', exit: 2, says: [NONE] },
    { what: 'a run that was ended', code: null, tests: '1 passed (1)', exit: 2, says: [NONE] },
  ])('$what is exit $exit', ({ code, tests, exit, says }) => {
    const stdout = ` Test Files  1 passed (1)\n      Tests  ${tests}\n`;

    expect(caseEnd({ code, signal: null, error: undefined, stdout, stderr: '' }, REAL)).toEqual({
      code: exit,
      lines: says,
    });
  });
});

describe('a command line that runs no check', () => {
  let out = '';
  beforeEach(() => {
    out = '';
    vi.spyOn(process.stdout, 'write').mockImplementation((text) => {
      out += String(text);
      return true;
    });
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each([
    { what: 'a file list', args: ['a.test.ts'], says: 'a.test.ts' },
    { what: '--real without a case', args: ['--real', LIGHT], says: '-t "<case>"' },
    { what: '--real of no test', args: ['--real', B, '-t', 'x'], says: 'is no test file' },
    { what: 'an unknown --base', args: ['--base', 'nowhere'], says: 'git merge-base nowhere' },
  ])('$what did not run and says why', async ({ args, says }) => {
    expect(await main(args)).toBe(2);
    expect(out).toContain(says);
    expect(out.trimEnd().split('\n').at(-1)).toBe('touched: DID NOT RUN');
  });
});

describe('pnpm t', () => {
  const start = async (root: string, ...args: readonly string[]): Promise<Run> =>
    runChild(process.execPath, [TOUCHED, '--root', root, ...args], root);
  /** A repo of the planted files and `more`, with `changes` on top. */
  const changedRepo = async (changes: Files, more: Files = {}): Promise<string> => {
    const files = { ...cleanRepo(), '.gitignore': 'node_modules/\n', ...planted(), ...more };
    const root = writeRepo(files);
    await plantHistory(root, [{ files }]);
    await git(root, ['reset', '-q']);
    for (const [path, text] of Object.entries(changes)) {
      put(root, path, text);
    }
    return root;
  };

  // Only the whole command shows that git's change, vitest, ESLint, Prettier and tsc meet in one verdict; and what `-t` makes of a name
  // with brackets: the other case of that file is red.
  it(
    'a changed source runs its test with the checks and the types of the package that depends on it, its old neighbour without a test is a warning, and --real runs one case',
    { timeout: loadScaledMs(60_000) },
    async () => {
      const typed =
        '{ "extends": "../../tsconfig.json", "include": ["src"], "exclude": ["**/*.test.ts"] }\n';
      const root = await changedRepo(
        {
          [B]: 'export const b = Number(1);\n',
          [ALONE]: 'export const alone = 2;\n',
        },
        {
          'apps/daemon/package.json': '{ "name": "@fixture/daemon", "private": true }\n',
          'apps/daemon/tsconfig.json': typed,
          'tools/use/package.json':
            '{ "name": "@fixture/use", "private": true, "dependencies": { "@fixture/daemon": "workspace:*" } }\n',
          'tools/use/tsconfig.json': typed,
          'tools/use/src/use.ts': 'export const use = 1;\n',
        },
      );
      try {
        const [whole, one] = await Promise.all([
          start(root),
          start(root, '--real', REAL, '-t', 'real (one)'),
        ]);

        expect(whole.out.trimEnd().split('\n').at(-1), whole.out).toBe('touched: PASS');
        expect(whole.code).toBe(0);
        expect(
          ['vitest', 'eslint', 'prettier', 'tsc', 'knip', 'depcruise'].map((leg) =>
            legLine(whole.out, leg),
          ),
          whole.out,
        ).toEqual([
          expect.stringMatching(/^PASS/u),
          expect.stringMatching(/^PASS/u),
          expect.stringMatching(/^PASS/u),
          expect.stringMatching(/^PASS/u),
          expect.stringMatching(/^PASS/u),
          expect.stringMatching(/^PASS/u),
        ]);
        expect(whole.out).toContain('touched: types of 1 dependents checked: tools/use\n');
        // The root's project, the daemon's and the dependent's.
        expect(whole.out).toMatch(/^PASS tsc \d+\n {4}3 tsconfig files$/mu);
        expect(whole.out).toMatch(/^WARN untested/mu);
        expect(whole.out).not.toMatch(/duplication/u);
        expect(whole.out).toMatch(/touched: tests \d+\.\d s/u);
        expect(one.code, one.out).toBe(0);
        expect(one.out).toMatch(/Tests +1 passed \| 1 skipped/u);
      } finally {
        dropRepo(root);
      }
    },
  );

  // Only the whole command shows that the tests and the checks each reach the exit code: each start has one cause alone,
  // as with two in one the other would hide a lost one.
  it(
    'a red test alone is exit 1, and so are a badly formatted doc alone, with no test run, and an export nothing uses',
    { timeout: loadScaledMs(60_000) },
    async () => {
      const roots = await Promise.all([
        changedRepo({ [B]: 'export const b = Number(2);\n' }),
        changedRepo({ 'docs/a.md': '#   a\n' }),
        changedRepo({ [B]: 'export const b = 1;\nexport const unused = 2;\n' }),
      ]);
      try {
        const [test, doc, unused] = await Promise.all([
          start(roots[0]),
          start(roots[1]),
          start(roots[2]),
        ]);
        const ends = [test, doc, unused].map(({ code, out }) => ({
          code,
          verdict: out.trimEnd().split('\n').at(-1),
          red: out.match(/^FAIL .+(?= \d+$)/gmu),
        }));

        expect(ends, test.out + doc.out + unused.out).toEqual([
          { code: 1, verdict: 'touched: FAIL', red: ['FAIL vitest'] },
          { code: 1, verdict: 'touched: FAIL', red: ['FAIL prettier'] },
          { code: 1, verdict: 'touched: FAIL', red: ['FAIL knip'] },
        ]);
        expect(legLine(doc.out, 'tests')).toMatch(/^SKIP/u);
      } finally {
        roots.forEach((root) => {
          dropRepo(root);
        });
      }
    },
  );

  // Only tsc's own listing shows which project holds a file: the root one passes over a type error in a package's test. The Vue
  // dependent has no vue-tsc here: that its leg says so shows that plain tsc did not take it.
  it(
    'the types of a changed file are checked in the project that holds it, those of a dependent in its own, and what no project holds did not run',
    { timeout: loadScaledMs(60_000) },
    async () => {
      const own = 'apps/p/src/p.test.ts';
      const root = writeRepo({
        'tsconfig.json':
          '{ "compilerOptions": { "strict": true, "types": [] }, "include": ["apps"], "exclude": ["**/*.test.ts"] }\n',
        'apps/p/tsconfig.json':
          '{ "compilerOptions": { "strict": true, "types": [] }, "include": ["src"] }\n',
        'apps/p/src/p.ts': 'export const p = 1;\n',
        [own]: "export const wrong: number = 'text';\n",
        'loose/x.ts': 'export const x = 1;\n',
        'packages/config/tsconfig/vue.json':
          '{ "compilerOptions": { "strict": true, "types": [] } }\n',
        'tools/ui/tsconfig.json':
          '{ "extends": "../../packages/config/tsconfig/vue.json", "include": ["*.ts"] }\n',
        'tools/ui/u.ts': 'export const u = 1;\n',
        'tools/use/tsconfig.json':
          '{ "compilerOptions": { "strict": true, "types": [] }, "include": ["*.ts"] }\n',
        'tools/use/use.ts': "export const used: number = 'broken caller';\n",
      });
      try {
        const legs = await changedTypes(root, change([own, 'loose/x.ts']), {
          configs: ['tools/ui/tsconfig.json', 'tools/use/tsconfig.json'],
          untyped: ['tools/bare'],
        });

        expect(legs.map((l) => `${l.leg} ${l.status}`)).toEqual([
          'tsc FAIL',
          'vue-tsc DID-NOT-RUN',
          'types DID-NOT-RUN',
        ]);
        expect(legs[0]?.detail.join('\n')).toContain(`${own}(1,14): error TS2322`);
        expect(legs[0]?.detail.join('\n')).toContain('tools/use/use.ts(1,14): error TS2322');
        expect(legs[1]?.detail.join('\n')).toContain('tools/ui/tsconfig.json');
        expect(legs[2]?.detail).toEqual([
          expect.stringContaining('loose/x.ts is in no tsconfig.json'),
          'tools/bare is in the change or depends on it and has no tsconfig.json. Fix: add one',
        ]);
      } finally {
        dropRepo(root);
      }
    },
  );
});
