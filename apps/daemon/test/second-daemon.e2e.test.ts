// @layer e2e. A second daemon on the same dataDir (S7 R2, AC3): it waits on daemon.lock for 10000 ms, exits daemon.store-locked, and the first keeps answering.
// eslint-disable-next-line no-restricted-imports -- the test builds and reads its own temp data folder
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LOOPBACK_TIMEOUT_MS, loadScaledMs, loopbackFetch } from '@exile-workbench/config/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { HURRIED, ready, spawnMainDaemon, type Daemon } from './spawned-daemon.ts';

const TEST_TIMEOUT_MS = loadScaledMs(60_000);

const call = async (
  port: number,
  request: { readonly method: 'GET' | 'POST'; readonly path: string; readonly token?: string },
): Promise<number> => {
  const response = await loopbackFetch(port, request.path, {
    signal: AbortSignal.timeout(LOOPBACK_TIMEOUT_MS),
    method: request.method,
    headers: request.token === undefined ? {} : { 'x-apt-token': request.token },
  });
  await response.arrayBuffer();
  return response.status;
};

// Kept at this level for two processes on one lock file.
describe('second daemon', () => {
  const folders: string[] = [];
  const daemons: Daemon[] = [];
  afterEach(async () => {
    for (const daemon of daemons.splice(0)) {
      if (daemon.child.exitCode === null) {
        daemon.child.kill();
        await daemon.exited;
      }
    }
    await Promise.all(
      folders.splice(0).map(async (dir) => rm(dir, { recursive: true, force: true })),
    );
  });

  it(
    'exits daemon.store-locked after at least 10 s and the first still answers',
    async () => {
      const dataDir = await mkdtemp(join(tmpdir(), 'ew-daemon-second-'));
      folders.push(dataDir);
      const first = spawnMainDaemon(dataDir);
      daemons.push(first);
      const port = await ready(first);

      const second = spawnMainDaemon(dataDir, HURRIED);
      daemons.push(second);

      expect(await second.exited).toBe(1);
      const said = second.err.join('');
      expect(said).toMatch(/^daemon\.store-locked: /);
      // The 10 s are the second daemon's own clock, which runs 20 times faster here.
      expect(Number(/waited (\d+) ms/u.exec(said)?.[1])).toBeGreaterThanOrEqual(10_000);
      expect(await call(port, { method: 'GET', path: '/status' })).toBe(200);
      const token = await readFile(join(dataDir, 'daemon-token'), 'ascii');
      expect(await call(port, { method: 'POST', path: '/shutdown', token })).toBe(200);
      expect(await first.exited).toBe(0);
    },
    TEST_TIMEOUT_MS,
  );
});
