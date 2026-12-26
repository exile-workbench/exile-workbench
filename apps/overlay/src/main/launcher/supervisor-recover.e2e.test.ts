// @layer e2e. S16 R28, R29, AC31, AC32 (amended 09.12.2026): kill and recover on real processes: the supervisor spawns the fake bundle through the real spawner, a killed daemon is spawned again after the first backoff and answers ready, and the overlay's quit then stops it with POST /shutdown and spawns nothing more.
import { once } from 'node:events';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ChildProcess } from 'node:child_process';
import { loadScaledMs, spawnTracked } from '@exile-workbench/config/testing';
import { describe, expect, it, vi } from 'vitest';
import { createClock } from '../../adapters/clock.ts';
import { startFakeDaemon } from '../../../test/fake-daemon.ts';
import type { LaunchOptions } from './launcher.ts';
import { createSpawner } from './spawn.ts';
import { createSupervisor } from './supervisor.ts';

const BUNDLE = join(import.meta.dirname, '..', '..', '..', 'test', 'fixtures', 'fake-bundle.ts');
const WAIT = { timeout: 15_000, interval: 50 } as const;
// The test takes 2.1 s alone and 4.6 s held to 0.3 of a core (11.12.2026), past half the 5 s default: about 3x that.
const TEST_TIMEOUT_MS = loadScaledMs(15_000);

const freePort = async (): Promise<number> => {
  const probe = await startFakeDaemon({});
  await probe.close();
  return probe.port;
};

const isRunning = (child: ChildProcess): boolean =>
  child.exitCode === null && child.signalCode === null;

describe('supervisor on real processes', () => {
  it(
    'a killed daemon is spawned again after the first backoff and runs, and the quit then stops it with POST /shutdown',
    { timeout: TEST_TIMEOUT_MS },
    async () => {
      const dataDir = mkdtempSync(join(tmpdir(), 'ew-supervisor-'));
      const children: ChildProcess[] = [];
      try {
        writeFileSync(
          join(dataDir, 'settings.json'),
          JSON.stringify({ daemon: { port: await freePort() }, price: { trade: {} } }),
        );
        writeFileSync(join(dataDir, 'fake-bundle.json'), JSON.stringify({ readyAfterPolls: 1 }));
        const clock = createClock();
        const options: LaunchOptions = {
          dataDir,
          nodeExe: process.execPath,
          bundle: BUNDLE,
          log: () => undefined,
          readText: (path) =>
            existsSync(path)
              ? { ok: true, value: readFileSync(path, 'utf8') }
              : { ok: false, error: `ENOENT: ${path}` },
        };
        const supervisor = createSupervisor({
          options,
          ports: {
            spawn: createSpawner((file, args, spawnOptions) => {
              const child = spawnTracked(file, args, spawnOptions);
              children.push(child);
              return child;
            }),
            wait: clock.wait,
            now: clock.monoMs,
          },
        });
        supervisor.start();
        await vi.waitFor(() => {
          expect(supervisor.view()).toMatchObject({ kind: 'running', origin: 'started' });
        }, WAIT);

        children[0]?.kill();
        await vi.waitFor(() => {
          expect(supervisor.view()).toMatchObject({ kind: 'starting', restarting: { attempt: 1 } });
        }, WAIT);
        await vi.waitFor(() => {
          expect(children).toHaveLength(2);
          expect(supervisor.view()).toMatchObject({ kind: 'running', origin: 'started' });
        }, WAIT);

        await supervisor.quit();
        const second = children[1];
        if (second !== undefined && isRunning(second)) {
          await once(second, 'exit');
        }
        expect(readFileSync(join(dataDir, 'shutdown.log'), 'utf8')).toBe('shutdown\n');
        expect(children).toHaveLength(2);
      } finally {
        for (const child of children) {
          if (isRunning(child)) {
            child.kill();
            await once(child, 'exit');
          }
        }
        rmSync(dataDir, { recursive: true, force: true });
      }
    },
  );
});
