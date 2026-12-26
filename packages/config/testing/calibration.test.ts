// @layer unit. The calibrated ceilings scale with the gate's number, and no number or an unusable one gives the fixed ceilings, never a division or a failure.
import { describe, expect, it } from 'vitest';
import {
  FIXED_CEILINGS,
  FIXED_RUN_CEILINGS,
  fileCeilings,
  LEG_TIMEOUT_MS,
  LOAD_BOUND_MAX_MS,
  loadScaledMs,
  measureCalibration,
  runCeilings,
  TIMEOUT_FACTOR_CAP,
  timeoutScale,
} from './calibration.ts';

describe('calibration', () => {
  it('scales the per-file and run ceilings by the calibration', () => {
    expect(fileCeilings('250')).toEqual({
      ceilings: { unitMs: 1000, moduleMs: 5000 },
      note: 'budget: calibration 250 ms, ceilings unit 1000 ms, module 5000 ms',
    });
    expect(fileCeilings('500').ceilings).toEqual({ unitMs: 2000, moduleMs: 10_000 });
    expect(runCeilings(250)).toEqual({ affectedMs: 60_000, fullMs: 120_000 });
    expect(runCeilings(100)).toEqual({ affectedMs: 24_000, fullMs: 48_000 });
  });

  it('with no calibration uses the fixed ceilings silently', () => {
    expect(fileCeilings(undefined)).toEqual({ ceilings: FIXED_CEILINGS, note: undefined });
    expect(runCeilings(undefined)).toEqual(FIXED_RUN_CEILINGS);
    expect(FIXED_CEILINGS).toEqual({ unitMs: 1000, moduleMs: 5000 });
  });

  it.each([
    ['0', 'not above 0'],
    ['-3', 'not above 0'],
    ['', 'not a number'],
    ['abc', 'not a number'],
    ['Infinity', 'not a number'],
    ['0.1', 'not a whole number of ms'],
    ['1.5', 'not a whole number of ms'],
  ])('an unusable calibration "%s" falls back to the fixed ceilings and says why', (raw, why) => {
    expect(fileCeilings(raw)).toEqual({
      ceilings: FIXED_CEILINGS,
      note: `budget: calibration "${raw}" unusable (${why}), fixed ceilings unit 1000 ms, module 5000 ms`,
    });
  });

  it('times the workload with the given clock', () => {
    const ticks = [10, 262.4];
    expect(measureCalibration(() => ticks.shift() ?? 0)).toBe(252);
  });
});

const GAME = { ok: true, names: ['PathOfExileSteam.exe'] } as const;

describe('timeout scale', () => {
  it('a machine at or under the reference keeps the vitest defaults', () => {
    expect(timeoutScale(250)).toEqual({
      factor: 1,
      testMs: 5000,
      hookMs: 10_000,
      line: 'timeouts x1 (test 5000 ms, hook 10000 ms)',
    });
    expect(timeoutScale(100).factor).toBe(1);
  });

  it('a loaded machine scales both timeouts by calibration over the reference', () => {
    expect(timeoutScale(500)).toEqual({
      factor: 2,
      testMs: 10_000,
      hookMs: 20_000,
      line: 'timeouts x2 (test 10000 ms, hook 20000 ms)',
    });
    expect(timeoutScale(318).factor).toBe(1.27);
  });

  it('heavy load stops at the cap and says so', () => {
    expect(timeoutScale(5000)).toEqual({
      factor: TIMEOUT_FACTOR_CAP,
      testMs: 20_000,
      hookMs: 40_000,
      line: 'timeouts x4 capped (calibration 5000 ms is x20 the reference; test 20000 ms, hook 40000 ms)',
    });
  });

  it('a running game raises the factor to x3 and names the game', () => {
    expect(timeoutScale(250, GAME)).toEqual({
      factor: 3,
      testMs: 15_000,
      hookMs: 30_000,
      line: 'timeouts x3 (game running: PathOfExileSteam.exe; test 15000 ms, hook 30000 ms)',
    });
  });

  it('a running game under a higher calibration factor keeps that factor and still names the game', () => {
    expect(timeoutScale(875, GAME)).toEqual({
      factor: 3.5,
      testMs: 17_500,
      hookMs: 35_000,
      line: 'timeouts x3.5 (game running: PathOfExileSteam.exe; test 17500 ms, hook 35000 ms)',
    });
  });

  it('a running game on a heavily loaded machine stops at the cap, both named', () => {
    expect(timeoutScale(5000, GAME).line).toBe(
      'timeouts x4 capped (game running: PathOfExileSteam.exe; calibration 5000 ms is x20 the reference; test 20000 ms, hook 40000 ms)',
    );
  });

  it('a running game with no usable calibration is x3, names the game and keeps the warning', () => {
    expect(timeoutScale(undefined, GAME)).toEqual({
      factor: 3,
      testMs: 15_000,
      hookMs: 30_000,
      line: 'timeouts x3 (game running: PathOfExileSteam.exe; test 15000 ms, hook 30000 ms; warning: no usable calibration)',
    });
  });

  it('a probe that saw no game is the same as no probe', () => {
    expect(timeoutScale(500, { ok: true, names: [] })).toEqual(timeoutScale(500));
  });

  it('a run that crowds the processors itself stretches the bounds by that much more, up to the cap', () => {
    expect(timeoutScale(100, undefined, 2).factor).toBe(2);
    expect(timeoutScale(375, undefined, 2)).toMatchObject({ factor: 3, testMs: 15_000 });
    expect(timeoutScale(500, undefined, 2).factor).toBe(4);
    expect(timeoutScale(250, undefined, 2).line).toContain('x2 for its own workers');
  });

  it('a failed game probe on a heavily loaded machine keeps the cap and the probe warning', () => {
    expect(timeoutScale(5000, { ok: false, why: 'tasklist exited 1' }).line).toBe(
      'timeouts x4 capped (calibration 5000 ms is x20 the reference; test 20000 ms, hook 40000 ms; warning: game probe failed: tasklist exited 1)',
    );
  });

  it('a failed game probe keeps the calibration factor and warns', () => {
    expect(timeoutScale(500, { ok: false, why: 'tasklist exited 1' })).toEqual({
      factor: 2,
      testMs: 10_000,
      hookMs: 20_000,
      line: 'timeouts x2 (test 10000 ms, hook 20000 ms; warning: game probe failed: tasklist exited 1)',
    });
  });

  it.each([[undefined], [Number.NaN], [0], [-5], [Number.POSITIVE_INFINITY]])(
    'no usable calibration (%s) is factor 1 with a warning, never a throw',
    (ms) => {
      expect(timeoutScale(ms)).toEqual({
        factor: 1,
        testMs: 5000,
        hookMs: 10_000,
        line: 'timeouts x1 (test 5000 ms, hook 10000 ms; warning: no usable calibration)',
      });
    },
  );

  it('no usable calibration and a failed probe keep both warnings', () => {
    expect(timeoutScale(undefined, { ok: false, why: 'tasklist exited 1' }).line).toBe(
      'timeouts x1 (test 5000 ms, hook 10000 ms; warning: no usable calibration; warning: game probe failed: tasklist exited 1)',
    );
  });
});

describe('load-scaled bound', () => {
  it('scales a wall-time bound by the gate factor, never below the bound or above the cap', () => {
    // A 2923 ms stop on a loaded machine breaks the bare 1500 ms bound, not the x2 gate's one.
    expect(2923).toBeGreaterThan(loadScaledMs(1500, '1', '250'));
    expect(2923).toBeLessThan(loadScaledMs(1500, '2', '250'));
    expect(loadScaledMs(1500, '1.27', '250')).toBe(1905);
    expect(loadScaledMs(6000, '4', '250')).toBe(24_000);
    expect(loadScaledMs(6000, '9', '250')).toBe(6000 * TIMEOUT_FACTOR_CAP);
    // An absent argument is not in this list: it reads the gate's own factor (EW_TIMEOUT_FACTOR), 1.04 on a busy run.
    for (const unusable of ['', 'x4', '0.5', '0', '-2', 'NaN', 'Infinity']) {
      expect(loadScaledMs(6000, unusable, '250')).toBe(6000);
    }
  });

  it('a scaled bound stays under the gate leg timeout: 240 s at x4 is held to the clamp, 5 s is untouched, the clamp is below the leg', () => {
    expect(LOAD_BOUND_MAX_MS).toBe(540_000);
    expect(LOAD_BOUND_MAX_MS).toBeLessThan(LEG_TIMEOUT_MS);
    expect(loadScaledMs(240_000, '4', '250')).toBe(540_000);
    expect(loadScaledMs(600_000, '1', '250')).toBe(540_000);
    expect(loadScaledMs(5000, '4', '250')).toBe(20_000);
    expect(loadScaledMs(5000, '1', '250')).toBe(5000);
  });

  it('a factor with no calibration beside it (a stray shell variable, not the gate) is x1', () => {
    expect(loadScaledMs(1500, '4', ' ')).toBe(1500);
    expect(loadScaledMs(1500, '4', '')).toBe(1500);
    expect(loadScaledMs(1500, '4', '250')).toBe(6000);
  });
});
