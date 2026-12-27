// @layer unit. The budget leg is SKIP with the reason while a game process runs, runs as before with the game closed, is did-not-run when the process probe fails, and never reads a refusal, a crash or a timeout as a pass.
import { fileURLToPath, URL } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { refuseWhileGameRuns } from '../packages/config/testing/game-processes.ts';
import {
  budgetLeg,
  exitCodeOf,
  finishRun,
  greenRecordHold,
  mainVitestArgs,
  scaledTimeouts,
  vitestEnv,
  vitestRunArgs,
} from './gate.mjs';
import { affectedWorkspaces } from './workspaces.mjs';

type Leg = Awaited<ReturnType<typeof budgetLeg>>;
type Workspace = Parameters<typeof budgetLeg>[1][number];
type Io = NonNullable<Parameters<typeof budgetLeg>[2]>;
type Probe = Io['probe'];
type RunBudget = Io['runBudget'];
type GameProbe = Awaited<ReturnType<Probe>>;
type Run = Awaited<ReturnType<RunBudget>>;

const GAME = 'PathOfExileSteam.exe';
const SUMMARY_LINE = 'budget: 2 files checked, 0 over or unlabelled';
const GAME_SKIP_DETAIL = [`game running: ${GAME}, budgets not measured`] as const;
const HOLD_LINE = `budget SKIP (game running: ${GAME}), full-green base not recorded`;

const result = (over: Partial<Run>): Run => ({
  code: 0,
  signal: null,
  error: undefined,
  stdout: `${SUMMARY_LINE}\n`,
  stderr: '',
  ...over,
});

const daemon = (): Workspace[] => [{ dir: 'apps/daemon', name: '@ew/daemon', uses: [] }];
// This repo: apps/daemon/test/budget exists, so the leg reaches the probe.
const BUDGET_DIR_ROOT = fileURLToPath(new URL('../', import.meta.url));

const counting = (
  r: Run = result({}),
): { readonly calls: () => number; readonly runBudget: RunBudget } => {
  let calls = 0;
  const runBudget: RunBudget = async () => {
    calls += 1;
    return Promise.resolve(r);
  };
  return { calls: () => calls, runBudget };
};

/** Answers each probe call in turn; the last answer repeats. */
const probing = (...answers: readonly GameProbe[]): Probe => {
  let calls = 0;
  return async () => {
    const answer = answers[Math.min(calls, answers.length - 1)];
    calls += 1;
    return answer === undefined
      ? Promise.reject(new Error('no probe answer'))
      : Promise.resolve(answer);
  };
};

const CLOSED = { ok: true, names: [] } as const satisfies GameProbe;
const RUNNING = { ok: true, names: [GAME] } as const satisfies GameProbe;

const legAfter = async (r: Run, ...answers: readonly GameProbe[]): Promise<Leg> =>
  budgetLeg(BUDGET_DIR_ROOT, daemon(), {
    probe: probing(...(answers.length === 0 ? [CLOSED] : answers)),
    runBudget: counting(r).runBudget,
  });

const pass = (): Leg => ({ leg: 'eslint', status: 'PASS', ms: 1, detail: [] });

describe('gate budget leg: the game before the run', () => {
  it('a running game is SKIP with the image named', async () => {
    const l = await legAfter(result({}), RUNNING);

    expect(l.status).toBe('SKIP');
    expect(l.detail).toEqual(GAME_SKIP_DETAIL);
  });

  it('a running game runs no budget test', async () => {
    const box = counting();

    await budgetLeg(BUDGET_DIR_ROOT, daemon(), {
      probe: probing(RUNNING),
      runBudget: box.runBudget,
    });

    expect(box.calls()).toBe(0);
  });

  it('a game SKIP leaves the gate exit to the other legs', async () => {
    const l = await legAfter(result({}), RUNNING);

    expect(exitCodeOf([pass(), l])).toBe(0);
    expect(exitCodeOf([{ ...pass(), status: 'FAIL' }, l])).toBe(1);
  });

  it('a game SKIP holds the full-green record', async () => {
    const l = await legAfter(result({}), RUNNING);

    expect(greenRecordHold([pass(), l])).toBe(HOLD_LINE);
  });

  it('a closed game runs the budget tests and passes', async () => {
    const box = counting();

    const l = await budgetLeg(BUDGET_DIR_ROOT, daemon(), {
      probe: probing(CLOSED),
      runBudget: box.runBudget,
    });

    expect(l.status).toBe('PASS');
    expect(box.calls()).toBe(1);
    expect(greenRecordHold([pass(), l])).toBeUndefined();
  });

  it('a failing process probe is did-not-run, never SKIP or PASS, and nothing runs', async () => {
    const box = counting();
    const probe = probing({ ok: false, why: 'tasklist exited 1' });

    const l = await budgetLeg(BUDGET_DIR_ROOT, daemon(), { probe, runBudget: box.runBudget });

    expect(l.status).toBe('DID-NOT-RUN');
    expect(l.detail).toEqual(['game probe failed: tasklist exited 1, budgets not measured']);
    expect(box.calls()).toBe(0);
    expect(exitCodeOf([pass(), l])).toBe(2);
  });

  it.each([
    ['patches/apt/0004-set-clipboard.patch', ['apps/daemon', 'packages/game-data']],
    ['patches/ee2/0012-item-property-rows.patch', ['apps/daemon', 'packages/game-data']],
    ['patches/ee2/0001-mount-panel.patch', []],
  ])('a commit of %s alone affects %j, so a core patch owes the budgets', async (patch, dirs) => {
    const all = ['apps/daemon', 'apps/overlay', 'packages/game-data'].map((dir) => ({
      dir,
      name: dir,
      uses: [],
    }));
    const sel = {
      recordPath: '',
      base: 'a',
      touched: [patch],
      changed: [patch],
      trigger: undefined,
      full: false,
    };
    const affected = affectedWorkspaces(all, sel);
    const held = await budgetLeg(BUDGET_DIR_ROOT, affected, {
      probe: async () => Promise.resolve({ ok: true, names: [GAME] }),
      runBudget: async () => Promise.reject(new Error('a game runs: nothing may start')),
    });

    expect(affected.map((w) => w.dir)).toEqual(dirs);
    expect(finishRun([held])).toBe(dirs.length > 0 ? 'hold' : 'record');
  });

  it('apps/daemon not affected stays SKIP without probing, and frees the green record', async () => {
    const box = counting();
    const probe: Probe = async () => Promise.reject(new Error('probed'));

    const l = await budgetLeg(BUDGET_DIR_ROOT, [], { probe, runBudget: box.runBudget });

    expect(l.status).toBe('SKIP');
    expect(l.detail).toEqual(['apps/daemon is not in the affected set']);
    expect(greenRecordHold([pass(), l])).toBeUndefined();
  });
});

describe('gate budget leg: the game during the run', () => {
  const refusedRun = (): Run =>
    result({
      stdout: [
        'stderr | apps/daemon/test/budget/start.budget.test.ts > start budget > 5 fresh',
        `${refuseWhileGameRuns([GAME])}\r`,
        '',
        '      Tests  3 passed | 1 skipped (4)',
        SUMMARY_LINE,
        '',
      ].join('\n'),
    });

  it('the guard refusing a skipped test is the same game SKIP', async () => {
    const l = await legAfter(refusedRun(), CLOSED, CLOSED);

    expect(l.status).toBe('SKIP');
    expect(l.detail).toEqual(GAME_SKIP_DETAIL);
  });

  it('the guard refusing a skipped test holds the full-green record', async () => {
    const l = await legAfter(refusedRun(), CLOSED, CLOSED);

    expect(greenRecordHold([pass(), l])).toBe(HOLD_LINE);
  });

  it('a game the probe after the run sees is SKIP with its image named', async () => {
    const l = await legAfter(result({}), CLOSED, RUNNING);

    expect(l.status).toBe('SKIP');
    expect(l.detail).toEqual(GAME_SKIP_DETAIL);
  });

  it('a game the probe after the run sees holds the full-green record', async () => {
    const l = await legAfter(result({}), CLOSED, RUNNING);

    expect(finishRun([pass(), l])).toBe('hold');
  });

  it('a failed probe after a passing run is did-not-run, never PASS', async () => {
    const l = await legAfter(result({}), CLOSED, { ok: false, why: 'tasklist exited 1' });

    expect(l.status).toBe('DID-NOT-RUN');
    expect(l.detail[0]).toBe('game probe after the run failed: tasklist exited 1');
  });
});

describe('gate budget leg: a refusal never hides a failure or a crash', () => {
  it('a failing test whose output quotes the refusal line, game closed, is FAIL', async () => {
    const quoted = result({
      code: 1,
      stdout: [
        ' FAIL  apps/daemon/test/budget/game-closed.test.ts > the refusal line',
        'AssertionError: expected values to be strictly equal',
        `- ${refuseWhileGameRuns([GAME])}`,
        refuseWhileGameRuns([GAME]),
        '      Tests  1 failed | 3 passed (4)',
        SUMMARY_LINE,
      ].join('\n'),
    });

    const l = await legAfter(quoted, CLOSED, CLOSED);

    expect(l.status).toBe('FAIL');
  });

  it('memory over its budget while the start guard refused is SKIP, the game named (D1)', async () => {
    const both = result({
      code: 1,
      stdout: [
        'stderr | apps/daemon/test/budget/start.budget.test.ts > start budget > 5 fresh',
        refuseWhileGameRuns([GAME]),
        ' FAIL  apps/daemon/test/budget/memory.budget.test.ts > memory budget',
        'memory budget: working set 162.0 MB (169869312 bytes) over 150 MB',
        '      Tests  1 failed | 2 passed | 1 skipped (4)',
        SUMMARY_LINE,
      ].join('\n'),
    });

    const l = await legAfter(both, CLOSED, CLOSED);

    expect(l.status).toBe('SKIP');
    expect(l.detail).toEqual([`budget not measured cleanly: game running: ${GAME}`]);
    expect(exitCodeOf([pass(), l])).toBe(0);
  });

  it('a failed budget run with a game the probe after the run sees is SKIP and holds the record (D1)', async () => {
    const failed = result({
      code: 1,
      stdout: `      Tests  1 failed | 3 passed (4)\n${SUMMARY_LINE}\n`,
    });

    const l = await legAfter(failed, CLOSED, RUNNING);

    expect(l.status).toBe('SKIP');
    expect(l.detail).toEqual([`budget not measured cleanly: game running: ${GAME}`]);
    expect(finishRun([pass(), l])).toBe('hold');
    expect(greenRecordHold([pass(), l])).toBe(HOLD_LINE);
  });

  it('a failed budget run with a game seen, then a crash, stays did-not-run (D1)', async () => {
    const killed = result({
      code: null,
      signal: 'SIGKILL',
      error: 'timed out after 600000 ms',
      stdout: refuseWhileGameRuns([GAME]),
    });

    const l = await legAfter(killed, CLOSED, RUNNING);

    expect(l.status).toBe('DID-NOT-RUN');
  });

  it('a refusal and then a killed run with no summary is did-not-run, exit 2', async () => {
    const killed = result({
      code: null,
      signal: 'SIGKILL',
      error: 'timed out after 600000 ms',
      stdout: `stderr | apps/daemon/test/budget/memory.budget.test.ts > memory budget\n${refuseWhileGameRuns([GAME])}\n`,
    });

    const l = await legAfter(killed, CLOSED, CLOSED);

    expect(l.status).toBe('DID-NOT-RUN');
    expect(l.detail[0]).toBe('exit null, timed out after 600000 ms');
    expect(exitCodeOf([pass(), l])).toBe(2);
  });

  it('a run ended by a signal is did-not-run even with a summary line', async () => {
    const l = await legAfter(result({ code: null, signal: 'SIGTERM' }), CLOSED, CLOSED);

    expect(l.status).toBe('DID-NOT-RUN');
  });

  it('a run exiting 0 with no summary line is did-not-run', async () => {
    const l = await legAfter(result({ stdout: '' }), CLOSED, CLOSED);

    expect(l.status).toBe('DID-NOT-RUN');
    expect(l.detail[0]).toBe('exit 0, no reporter summary line');
  });

  it('a budget run exiting 0 with a skipped test and no game line is did-not-run, never PASS', async () => {
    const skipped = result({ stdout: `      Tests  3 passed | 1 skipped (4)\n${SUMMARY_LINE}\n` });

    const l = await legAfter(skipped, CLOSED, CLOSED);

    expect(l.status).toBe('DID-NOT-RUN');
    expect(l.detail[0]).toBe('1 skipped budget test without a game line, budgets not measured');
  });

  it('a refusal line with no skipped test measured everything and passes', async () => {
    const l = await legAfter(
      result({
        stdout: `${refuseWhileGameRuns([GAME])}\n      Tests  4 passed (4)\n${SUMMARY_LINE}\n`,
      }),
      CLOSED,
      CLOSED,
    );

    expect(l.status).toBe('PASS');
  });

  it('a budget run failing for another reason stays FAIL', async () => {
    const l = await legAfter(result({ code: 1, stderr: 'AssertionError\n' }), CLOSED, CLOSED);

    expect(l.status).toBe('FAIL');
  });
});

describe('gate green record', () => {
  const gameSkip = (): Leg => ({
    leg: 'budget',
    status: 'SKIP',
    ms: 1,
    detail: [...GAME_SKIP_DETAIL],
  });

  it('a game SKIP holds the record though every other leg passes', () => {
    expect(finishRun([pass(), gameSkip()])).toBe('hold');
  });

  it('an all-green run records', () => {
    expect(
      finishRun([
        pass(),
        {
          ...pass(),
          leg: 'budget',
          status: 'SKIP',
          detail: ['apps/daemon is not in the affected set'],
        },
      ]),
    ).toBe('record');
  });

  it('a failed run records nothing', () => {
    expect(finishRun([{ ...pass(), status: 'FAIL' }])).toBe('none');
  });

  it('a did-not-run leg records nothing', () => {
    expect(finishRun([pass(), { ...pass(), status: 'DID-NOT-RUN' }])).toBe('none');
  });
});

describe('gate vitest timeouts', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('the main run passes the scaled test and hook timeouts after the project filter', () => {
    const args = vitestRunArgs({ factor: 2, testMs: 10_000, hookMs: 20_000, line: '' });

    expect(args).toEqual([...mainVitestArgs(), '--testTimeout', '10000', '--hookTimeout', '20000']);
  });

  it('the main run hands the same factor to the tests as EW_TIMEOUT_FACTOR, beside the calibration', () => {
    const env = vitestEnv(
      { ms: 500, line: '' },
      { factor: 2, testMs: 10_000, hookMs: 20_000, line: '' },
    );

    expect(env['EW_TIMEOUT_FACTOR']).toBe('2');
    expect(env['EW_CALIBRATION_MS']).toBe('500');
  });

  it('the run is told to print no colour whatever the shell says, or the counts of its summary could not be read', () => {
    vi.stubEnv('NO_COLOR', undefined);
    vi.stubEnv('FORCE_COLOR', '1');
    const env = vitestEnv(
      { ms: 500, line: '' },
      { factor: 1, testMs: 5000, hookMs: 10_000, line: '' },
    );

    expect([env['NO_COLOR'], env['FORCE_COLOR']]).toEqual(['1', undefined]);
    expect(Object.hasOwn(env, 'FORCE_COLOR')).toBe(true);
  });

  it('a game the probe sees raises the factor to x3', async () => {
    const t = await scaledTimeouts(250, BUDGET_DIR_ROOT, probing(RUNNING));

    expect(t.factor).toBe(3);
    expect(t.testMs).toBe(15_000);
  });

  it('a closed game keeps the calibration factor', async () => {
    const t = await scaledTimeouts(250, BUDGET_DIR_ROOT, probing(CLOSED));

    expect(t.factor).toBe(1);
  });
});
