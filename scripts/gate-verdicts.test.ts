// @layer unit. What the gate makes of a tool's exit and output, of a selection and of its own arguments, as data.
// The tools themselves: gate.test.ts (green), gate-static.test.ts (red).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ceilingLeg,
  checkedFiles,
  describeBase,
  exitCodeOf,
  exitLeg,
  main,
  readVitest,
  report,
  selectionOf,
  staticRun,
  testsListed,
  tscLeg,
  typecheck,
  verdictLine,
  WHOLE_TREE,
  type Leg,
  type Run,
} from './gate.mjs';

const ranWith = (over: Partial<Run>): Run => ({
  code: 0,
  signal: null,
  error: undefined,
  stdout: '',
  stderr: '',
  ...over,
});
const legWith = (leg: string, status: Leg['status']): Leg => ({ leg, status, ms: 1, detail: [] });
const GREEN = 'a'.repeat(40);
const selected = (...touched: readonly string[]) =>
  selectionOf({ recordPath: '', base: GREEN, touched: [...touched], changed: [...touched] });

describe('what is said and the exit code', () => {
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
    vi.unstubAllEnvs();
  });
  const lastLine = (): string | undefined => said.trimEnd().split('\n').at(-1);

  it.each([
    { what: 'a mistyped --static', args: ['--statc'], verdict: 'gate: DID NOT RUN' },
    { what: 'an unknown flag', args: ['--static', '--fix'], verdict: 'static: DID NOT RUN' },
    { what: 'a file list', args: ['--static', 'a.ts'], verdict: 'static: DID NOT RUN' },
    {
      what: "a flag of the whole check's",
      args: ['--static', '--full-ceiling-ms', '1'],
      verdict: 'static: DID NOT RUN',
    },
  ])('$what is refused, never ignored: a throw anywhere is exit 2', async ({ args, verdict }) => {
    expect(await main(['--before-install', ...args])).toBe(2);
    expect(lastLine()).toBe(verdict);
    // The refusal of a run by hand would name the flag it was given.
    expect(said).not.toContain('with --before-install');
  });

  it.each([
    { who: 'gate', args: [] },
    { who: 'static', args: ['--static'] },
  ])(
    '$who by hand is one line that names pnpm t, on another machine too: its mark is for the PoB leg alone',
    async ({ who, args }) => {
      vi.stubEnv('CARGO_BUILD_BUILD_DIR', 'C:/build/far/b/k/{workspace-path-hash}');

      expect(await main(args)).toBe(2);
      expect(said.trimEnd().split('\n')).toEqual([
        expect.stringMatching(new RegExp(`^${who}: DID NOT RUN.*pnpm t.*--before-install`, 'u')),
      ]);
    },
  );

  it.each([
    { what: 'every leg passed', status: 'PASS', code: 0, verdict: 'static: PASS' },
    { what: 'a leg found something', status: 'FAIL', code: 1, verdict: 'static: FAIL' },
    { what: 'a leg crashed', status: 'DID-NOT-RUN', code: 2, verdict: 'static: DID NOT RUN' },
  ] as const)('--static when $what: exit $code, never a word of the gate', async (row) => {
    const checks = async () =>
      Promise.resolve([legWith('tsc', 'PASS'), legWith('eslint', row.status)]);

    expect(await staticRun('.', checks)).toBe(row.code);
    expect(lastLine()).toBe(row.verdict);
    expect(said).toContain(`${row.status} eslint 1\n`);
    expect(said).not.toContain('gate:');
  });

  it('a leg that did not run outweighs a red one, a skipped or a warned one is neither', () => {
    const quiet = [legWith('c', 'SKIP'), legWith('d', 'WARN')];
    const fail = legWith('a', 'FAIL');

    expect(exitCodeOf([fail, legWith('b', 'DID-NOT-RUN')])).toBe(2);
    expect(exitCodeOf([fail, ...quiet])).toBe(1);
    expect(exitCodeOf(quiet)).toBe(0);
    expect([0, 1, 2].map((code) => verdictLine('gate', code))).toEqual([
      'gate: PASS',
      'gate: FAIL',
      'gate: DID NOT RUN',
    ]);
  });

  it('a leg is its status, its name and its time, its reasons indented below', () => {
    report({ leg: 'eslint', status: 'FAIL', ms: 7, detail: ['a.ts no-debugger'] });

    expect(said).toBe('FAIL eslint 7\n    a.ts no-debugger\n');
  });
});

describe("a tool's exit", () => {
  it.each([
    { what: '0', over: { code: 0 }, status: 'PASS', says: [] },
    {
      what: '1 with its finding',
      over: { code: 1, stdout: 'old.ts no-debugger' },
      status: 'FAIL',
      says: ['old.ts no-debugger'],
    },
    {
      what: 'a crash',
      over: { code: 2, stderr: 'Error: planted config crash' },
      status: 'DID-NOT-RUN',
      says: ['exit 2', 'Error: planted config crash'],
    },
    { what: 'a signal', over: { code: null, signal: 'SIGTERM' }, status: 'DID-NOT-RUN', says: [] },
    {
      what: 'a timeout',
      over: { code: null, error: 'timed out after 5 ms' },
      status: 'DID-NOT-RUN',
      says: ['timed out after 5 ms'],
    },
  ])('$what is $status', ({ over, status, says }) => {
    const ended = exitLeg('eslint', 0, ranWith(over));

    expect(ended.status).toBe(status);
    expect(ended.detail).toEqual(expect.arrayContaining(says));
  });

  it('a type check with no config on a full run, or with a .vue config on plain tsc, did not run', async () => {
    const config = 'apps/ui/tsconfig.json';
    const none = await tscLeg('.', WHOLE_TREE, { all: [], configs: [], vueOnTsc: [] });
    const vue = await tscLeg('.', WHOLE_TREE, {
      all: [config],
      configs: [config],
      vueOnTsc: [config],
    });

    expect(none.status).toBe('DID-NOT-RUN');
    expect(vue).toMatchObject({
      status: 'DID-NOT-RUN',
      detail: [
        `${config} includes .vue files but does not extend packages/config/tsconfig/vue.json`,
      ],
    });
  });

  it.each([
    { what: 'errors found', over: { code: 2, stdout: 'a.ts(1,1): error TS2322: x' }, is: 'FAIL' },
    { what: 'no "error TS" line', over: { code: 1, stderr: 'heap' }, is: 'DID-NOT-RUN' },
    {
      what: 'killed after its first errors',
      over: { code: null, signal: 'SIGKILL', stdout: 'a.ts(1,1): error TS2322: x' },
      is: 'DID-NOT-RUN',
    },
    { what: 'out of time', over: { code: 0, error: 'timed out' }, is: 'DID-NOT-RUN' },
  ])('a type check of a project, $what, is $is beside a clean one', async ({ over, is }) => {
    const ends = new Map([['bad', ranWith(over)]]);
    const l = await typecheck('tsc', ['good', 'bad'], async (c) =>
      Promise.resolve(ends.get(c) ?? ranWith({})),
    );

    expect(l.status).toBe(is);
  });

  it('a listing that failed throws, one that ended names its files', () => {
    const stdout = '[{"file":"C:/r/a.test.ts"}]';

    expect(testsListed('C:/r', ranWith({ stdout }))).toEqual(['a.test.ts']);
    expect(() => testsListed('C:/r', ranWith({ code: 1, stderr: 'planted' }))).toThrow(
      /vitest list exit 1: .*planted/u,
    );
  });
});

describe('what a selection runs', () => {
  it('a lint config changed since the green base runs everything: an old file may break its new rule', () => {
    const config = 'packages/config/eslint/index.js';
    const sel = selected(config);

    expect([sel.full, sel.trigger]).toEqual([true, config]);
    expect(describeBase(sel)).toBe(
      `gate: base ${GREEN} (last full-green), full run: run-all trigger ${config}`,
    );
    expect(checkedFiles(sel)).toEqual({ lint: ['.'], format: ['.'] });
  });

  it('any other change stays with its own files, prose is held to its format alone', () => {
    const sel = selected('apps/a/x.ts', 'docs/a.md');

    expect(sel.full).toBe(false);
    expect(describeBase(sel)).toBe(`gate: base ${GREEN} (last full-green)`);
    expect(checkedFiles(sel)).toEqual({
      lint: ['apps/a/x.ts'],
      format: ['apps/a/x.ts', 'docs/a.md'],
    });
  });

  it('no green base is a full run', () => {
    const sel = selectionOf({ recordPath: '', base: undefined, touched: ['a.ts'], changed: [] });

    expect(sel.full).toBe(true);
    expect(describeBase(sel)).toBe('gate: full run, no full-green base recorded');
  });
});

describe("a vitest run's output", () => {
  const SUMMARY = 'budget: 3 files checked, 0 over or unlabelled';
  const SLOW = 'budget: FAIL apps/a.test.ts 1500 ms over the unit budget of 1000 ms';
  const read = (code: number, lines: readonly string[], picked: readonly string[] = []) =>
    readVitest(ranWith({ code, stdout: lines.join('\n') }), {
      timeouts: { line: 'timeouts x1' },
      picked,
      ms: 9,
    });
  const statuses = (run: ReturnType<typeof read>) => run.legs.map((l) => `${l.leg} ${l.status}`);

  it('a file over its budget is a warning with its line and the ceilings, and the run passes', () => {
    const ceilings = 'budget: calibration 250 ms, ceilings unit 1000 ms, module 5000 ms';
    const run = read(0, [ceilings, SLOW, SUMMARY]);

    expect(statuses(run)).toEqual(['vitest PASS', 'budget-reporter WARN']);
    expect(run.legs[1]?.detail).toEqual([ceilings, SLOW]);
    expect(run.files).toBe(3);
  });

  it.each([
    {
      what: 'a red exit with slow files alone: an error leaked out of a passing test',
      line: SLOW,
      legs: ['vitest FAIL', 'budget-reporter WARN'],
    },
    {
      what: 'a file with no layer header',
      line: 'budget: FAIL apps/bare.test.ts has no "// @layer unit|module|e2e|budget" line',
      legs: ['vitest PASS', 'budget-reporter FAIL'],
    },
  ])('$what: $legs', ({ line, legs }) => {
    expect(statuses(read(1, [line, SUMMARY]))).toEqual(legs);
  });

  it('a red file is named with its reasons, one outside the choice as a selector bug too', () => {
    const run = read(
      1,
      [
        'test: FAIL apps/red.test.ts',
        'test: WHY apps/red.test.ts timeout: hangs: Test timed out in 50ms.',
        'test: WHY apps/red.test.ts assertion: compares: expected 1 to be 2',
        SUMMARY,
      ],
      ['apps/other.test.ts'],
    );

    expect(run.failed).toEqual(['apps/red.test.ts']);
    expect(run.legs[0]?.detail).toEqual(
      expect.arrayContaining([
        'FAIL apps/red.test.ts (timeout: hangs: Test timed out in 50ms.; assertion: compares: expected 1 to be 2)',
        'selector bug: apps/red.test.ts failed outside the affected set',
      ]),
    );
  });

  it('skipped tests are counted by file, and a run without the summary line did not run', () => {
    const run = read(0, [
      'test: SKIP apps/s.test.ts 1',
      '      Tests  3 passed | 1 skipped (4)',
      SUMMARY,
    ]);

    expect([run.skipped, run.skips]).toEqual([1, [{ file: 'apps/s.test.ts', tests: 1 }]]);
    expect(statuses(read(0, []))).toEqual(['vitest DID-NOT-RUN', 'budget-reporter DID-NOT-RUN']);
  });
});

it('a run over its ceiling is a warning with both times', () => {
  expect(ceilingLeg('affected', 1500.4, 1000)).toEqual({
    leg: 'ceiling',
    status: 'WARN',
    ms: 1500,
    detail: ['affected run wall time 1500 ms, ceiling 1000 ms'],
  });
  expect(ceilingLeg('full', 900, 1000).status).toBe('PASS');
});
