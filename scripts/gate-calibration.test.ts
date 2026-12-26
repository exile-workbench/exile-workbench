// @layer unit. The gate's calibration step: a given or measured number is used, an unusable one is no calibration and says why.
import { describe, expect, it } from 'vitest';
import { calibrate } from './gate.mjs';

describe('gate calibration', () => {
  it('uses a given calibration and prints it', () => {
    expect(calibrate('250')).toEqual({ ms: 250, line: 'gate: calibration 250 ms' });
  });

  it.each([
    ['0', 'not above 0'],
    ['x', 'not a number'],
    ['0.1', 'not a whole number of ms'],
  ])('a calibration of "%s" is none: fixed ceilings, the reason printed', (raw, why) => {
    expect(calibrate(raw)).toEqual({
      ms: undefined,
      line: `gate: calibration "${raw}" unusable (${why}), fixed ceilings`,
    });
  });

  it('a measurement that throws or gives 0 is none: fixed ceilings, the reason printed', () => {
    const broken = (): number => {
      throw new Error('workload returned 1, not 2');
    };
    expect(calibrate(undefined, broken)).toEqual({
      ms: undefined,
      line: 'gate: calibration failed (workload returned 1, not 2), fixed ceilings',
    });
    expect(calibrate(undefined, () => 0)).toEqual({
      ms: undefined,
      line: 'gate: calibration "0" unusable (not above 0), fixed ceilings',
    });
  });

  it('measures the workload when none is given', () => {
    const { ms, line } = calibrate(undefined);
    expect(ms).toBeGreaterThan(0);
    expect(line).toBe(`gate: calibration ${String(ms)} ms`);
  });
});
