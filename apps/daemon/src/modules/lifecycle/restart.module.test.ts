// @layer module. S7 R8a: POST /restart without the token is refused 401 and the daemon runs on; with it, it answers { ok: true }, runs the stop path and ends the daemon with exit 75, which the overlay's supervisor starts again on; POST /shutdown still ends it with 0.
import { loadScaledMs } from '@exile-workbench/config/testing';
import { DAEMON_RESTART_EXIT_CODE } from '@exile-workbench/contracts/daemon-place';
import { afterEach, describe, expect, it } from 'vitest';
import { callComposed, composedDaemons } from '../../composed-daemon.testing.ts';

// One in-process daemon start and stop over a fresh store, under gate load.
const TEST_TIMEOUT_MS = loadScaledMs(60_000);

describe('lifecycle restart', () => {
  const kit = composedDaemons();
  afterEach(async () => {
    await kit.clean();
  });

  it(
    'POST /restart without the token answers 401 and the daemon keeps answering',
    async () => {
      const daemon = await kit.start(await kit.folder('ew-lifecycle-anonymous-'));

      const anonymous = await callComposed(daemon, {
        method: 'POST',
        path: '/restart',
        token: false,
      });
      const status = await callComposed(daemon, { method: 'GET', path: '/status' });

      expect(anonymous.status).toBe(401);
      expect(status.status).toBe(200);
      expect(daemon.ended()).toBe(false);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'POST /restart with the token answers ok and ends the daemon with exit 75',
    async () => {
      const daemon = await kit.start(await kit.folder('ew-lifecycle-restart-'));

      const restart = await callComposed(daemon, { method: 'POST', path: '/restart' });

      expect(DAEMON_RESTART_EXIT_CODE).toBe(75);
      expect(restart).toEqual({ status: 200, body: { ok: true } });
      expect(await daemon.exited).toBe(DAEMON_RESTART_EXIT_CODE);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'POST /shutdown with the token still ends the daemon with exit 0',
    async () => {
      const daemon = await kit.start(await kit.folder('ew-lifecycle-shutdown-'));

      const shutdown = await callComposed(daemon, { method: 'POST', path: '/shutdown' });

      expect(shutdown).toEqual({ status: 200, body: { ok: true } });
      expect(await daemon.exited).toBe(0);
    },
    TEST_TIMEOUT_MS,
  );
});
