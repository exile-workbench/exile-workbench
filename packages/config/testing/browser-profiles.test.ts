// @layer module. The end of a test's browser: Windows lists a killed process for seconds with no command line, so the query by its profile misses it and the driver waits for the process itself.
import { expect, it } from 'vitest';
import { endTrackedBrowser } from './browser-profiles.ts';
import { loadScaledMs } from './calibration.ts';
import { spawnTracked } from './children.ts';

it(
  'a browser the query by its profile does not list has ended all the same',
  { timeout: loadScaledMs(15_000) },
  async () => {
    const child = spawnTracked(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], {
      stdio: 'ignore',
    });

    await endTrackedBrowser(child, 'ew-no-profile-of-anyone');

    expect([child.exitCode, child.signalCode]).not.toEqual([null, null]);
  },
);
