// @layer module. Every bound on a browser or an Electron grows with the measured load, and the hook that ends one outlasts what it waits for.
import { afterEach, expect, it, vi } from 'vitest';
import { CALIBRATION_ENV, TIMEOUT_FACTOR_ENV } from './calibration.ts';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

const limitsAt = async (factor: string | undefined) => {
  vi.stubEnv(TIMEOUT_FACTOR_ENV, factor);
  vi.stubEnv(CALIBRATION_ENV, factor === undefined ? undefined : '500');
  vi.resetModules();
  return (await import('./program-limits.ts')).PROGRAM_MS;
};

it('a machine twice as slow has twice the time for each of them', async () => {
  const usual = Object.entries(await limitsAt(undefined));
  const slow = Object.entries(await limitsAt('2'));

  expect(usual.length).toBeGreaterThan(0);
  expect(slow).toEqual(usual.map(([name, ms]) => [name, ms * 2]));
});

it('the hook that ends a program outlasts its close, its kill and the look for what is left', async () => {
  const { cleanup, close, gone, query } = await limitsAt(undefined);

  expect(cleanup).toBeGreaterThan(close + gone + query);
});
