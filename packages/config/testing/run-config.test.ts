// @layer module. ADR-0008: what the repo's vitest config takes from the measured load, and the PoB files after all others.
import { afterEach, expect, it, vi } from 'vitest';
import { CALIBRATION_ENV, TIMEOUT_FACTOR_ENV } from './calibration.ts';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

// vitest hands --testTimeout to the projects and drops --hookTimeout (5.0.5): only the config reaches their hooks.
it.each([
  { factor: undefined, hookMs: 10_000 },
  { factor: '2.5', hookMs: 25_000 },
])('a hook has $hookMs ms at the load factor $factor', async ({ factor, hookMs }) => {
  vi.stubEnv(TIMEOUT_FACTOR_ENV, factor);
  vi.stubEnv(CALIBRATION_ENV, factor === undefined ? undefined : '625');
  vi.resetModules();

  const { default: config } = await import('../../../vitest.config.ts');

  expect(config.test?.hookTimeout).toBe(hookMs);
});

it('the PoB files are a group of their own after every other project', async () => {
  const { default: config } = await import('../../../vitest.config.ts');
  const late = (config.test?.projects ?? []).flatMap((project) =>
    typeof project === 'object' && 'test' in project && project.test.sequence?.groupOrder === 1
      ? [project.test.name]
      : [],
  );

  expect(late).toEqual(['pob-e2e']);
});
