// @layer e2e. S16 R33, AC64, S6 R25 (amended 23.12.2026): on real processes: the start check's stop of the daemon that runs from this dist, by its own /shutdown and the token of its data folder, and the process check and the kill the overlay's quit uses.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ChildProcess } from 'node:child_process';
import { parseJson } from '@exile-workbench/contracts';
import { DaemonPlaceSchema } from '@exile-workbench/contracts/daemon-place';
import { endTracked, loadScaledMs, spawnTracked } from '@exile-workbench/config/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { processPorts } from '../src/main/launcher/spawn.ts';
import { runsFrom } from '../src/main/launcher/stop-daemon.ts';
import { runningDaemon } from './running-daemon.mjs';

const WAIT = { timeout: loadScaledMs(10_000), interval: 25 } as const;
const TEST_MS = loadScaledMs(20_000);
const TOKEN = 'ab'.repeat(32);

// Stands for the daemon: it names its process and folder as writePlace does, takes POST /shutdown with its folder's token
// only, closes the port at once and holds its process a little longer, as the real one does while its stores close.
const DAEMON = `import { createServer } from 'node:http';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
const dataDir = process.argv[2];
const server = createServer((request, response) => {
  const ours = request.headers['x-apt-token'] === readFileSync(join(dataDir, 'daemon-token'), 'utf8');
  if (request.method !== 'POST' || request.url !== '/shutdown' || !ours) {
    response.writeHead(401).end('{"ok":false}');
    return;
  }
  response.end('{"ok":true}');
  server.close();
  server.closeIdleConnections();
  setTimeout(() => process.exit(0), 300);
});
server.listen(0, '127.0.0.1', () => {
  writeFileSync(join(dataDir, 'settings.json'), JSON.stringify({ daemon: { port: server.address().port } }));
  writeFileSync(join(dataDir, 'daemon-place.json'), JSON.stringify({ pid: process.pid, dir: import.meta.dirname }));
});
`;

describe('a running daemon of this dist', () => {
  const root = mkdtempSync(join(tmpdir(), 'ew-running-daemon-'));
  const started: ChildProcess[] = [];
  afterEach(async () => {
    await Promise.all(started.splice(0).map(endTracked));
    rmSync(root, { recursive: true, force: true });
  });

  /** A daemon running from `<root>/dist` over `<root>/data`, once it named itself. */
  const startOne = async () => {
    const dist = join(root, 'dist');
    const dataDir = join(root, 'data');
    mkdirSync(dist, { recursive: true });
    mkdirSync(dataDir, { recursive: true });
    writeFileSync(join(dist, 'daemon.mjs'), DAEMON);
    writeFileSync(join(dataDir, 'daemon-token'), TOKEN);
    const child = spawnTracked(process.execPath, [join(dist, 'daemon.mjs'), dataDir], {
      stdio: 'ignore',
    });
    started.push(child);
    const place = await vi.waitFor(() => {
      const text = readFileSync(join(dataDir, 'daemon-place.json'), 'utf8');
      const read = parseJson(text, DaemonPlaceSchema, 'daemon-place.json');
      if (!read.ok) {
        throw new Error('daemon-place.json is not whole yet');
      }
      return read.value;
    }, WAIT);
    return { dist, dataDir, place };
  };

  it(
    'is stopped by its own /shutdown, and the stop settles once its process is gone',
    { timeout: TEST_MS },
    async () => {
      const { dist, dataDir, place } = await startOne();

      expect(await runningDaemon({ dataDir, dist: join(root, 'another', 'dist') })).toBeNull();
      const running = await runningDaemon({ dataDir, dist: dist.toUpperCase() });
      expect(running?.pid).toBe(place.pid);
      expect(await running?.stop()).toBe('gone');

      expect(processPorts.alive(place.pid)).toBe(false);
      expect(await runningDaemon({ dataDir, dist })).toBeNull();
    },
  );

  it(
    'is found in the process list by its command line, and ended by its number',
    { timeout: TEST_MS },
    async () => {
      const { dist, place } = await startOne();

      const found = (await processPorts.daemons())?.find(({ pid }) => pid === place.pid);
      expect(runsFrom(found?.command ?? '', dist)).toBe(true);
      expect(runsFrom(found?.command ?? '', join(root, 'another'))).toBe(false);
      expect(processPorts.kill(place.pid)).toBeNull();

      await vi.waitFor(() => {
        expect(processPorts.alive(place.pid)).toBe(false);
      }, WAIT);
      expect(processPorts.kill(place.pid)).toContain('ESRCH');
    },
  );

  it(
    'is asked and stopped all the same when the process list cannot be read',
    { timeout: TEST_MS },
    async () => {
      const { dist, dataDir, place } = await startOne();
      const unread = {
        ...processPorts,
        daemons: async () => processPorts.daemons(AbortSignal.abort()),
      };
      expect(await unread.daemons()).toBeNull();

      const running = await runningDaemon({ dataDir, dist }, unread);

      expect(running?.pid).toBe(place.pid);
      expect(await running?.stop()).toBe('gone');
      expect(processPorts.alive(place.pid)).toBe(false);
    },
  );
});
