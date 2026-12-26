// @layer module. ADR-0008: a run of named files builds the daemon when one of them starts it, over this repo's own tests.
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import { loadScaledMs } from '../../packages/config/testing/index.ts';
import { builtDaemonFiles, runReadsDaemon } from './daemon-readers.mjs';

const UNIT = 'packages/pob/src/why/worth.test.ts';
const DIRECT = 'apps/daemon/test/bundle.e2e.test.ts';
const HELPED = 'apps/browser-ext/test/e2e/ninja.e2e.test.ts';
const OTHER = 'scripts/vendor-update.test.ts';
const root = (): string => fileURLToPath(new URL('../../', import.meta.url));

it('a run that names no files reads it, one of unit files alone does not, and neither reads the repo for it', async () => {
  const unread = async (): Promise<never> => Promise.reject(new Error('the repo was read'));

  expect(await runReadsDaemon(root(), ['run'], unread)).toBe(true);
  expect(await runReadsDaemon(root(), ['run', 'bundle'], unread)).toBe(true);
  expect(await runReadsDaemon(root(), ['run', UNIT], unread)).toBe(false);
});

it(
  'a run reads it when one of its tests calls testDaemonDist, itself or through a helper, and not for another program',
  { timeout: loadScaledMs(20_000) },
  async () => {
    const built = await builtDaemonFiles(root());
    const reads = async (...files: readonly string[]): Promise<boolean> =>
      runReadsDaemon(root(), ['run', ...files], async () => Promise.resolve(built));

    expect([await reads(DIRECT), await reads(UNIT, HELPED), await reads(OTHER)]).toEqual([
      true,
      true,
      false,
    ]);
  },
);
