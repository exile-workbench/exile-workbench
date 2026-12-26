// @layer e2e. AC38: `--rebuild repair` while a real child holds daemon.lock exits 2 with store-locked and leaves the state file unchanged (S9 R28).
// eslint-disable-next-line no-restricted-imports -- the test builds and reads its own temp data folder (S9 constraints: AC38)
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
// eslint-disable-next-line no-restricted-imports -- the test clock fires its short timers on a real macrotask
import { setImmediate as onMacrotask } from 'node:timers';
import { afterEach, describe, expect, it } from 'vitest';
import { loadScaledMs, spawnTracked } from '@exile-workbench/config/testing';
import type { Clock } from '../adapters/clock.ts';
import { runRebuild } from './rebuild.ts';
import { createStoreLog, openDaemonStore } from './store.ts';

type ChildProcess = ReturnType<typeof spawnTracked>;

const HOLDER = fileURLToPath(
  new URL('../../../../packages/store/testing/lock-holder.ts', import.meta.url),
);
const NOON_27 = Date.UTC(2026, 9, 27, 12, 0, 0);
const HELD_TIMER_MS = 1000;
const TEST_TIMEOUT_MS = loadScaledMs(30_000);

/** Monotonic time moves only by a sleep, so the 10000 ms lock wait passes on this clock in a few macrotasks. */
const fakeClock = (): Clock => {
  const mono = { ms: 0 };
  const sleep = async (ms: number): Promise<void> => {
    if (ms >= HELD_TIMER_MS) {
      return new Promise<void>(() => undefined);
    }
    mono.ms += ms;
    return new Promise<void>((resolve) => {
      onMacrotask(resolve);
    });
  };
  return {
    nowMs: () => NOON_27,
    monoMs: () => mono.ms,
    sleep,
    setTimer: (ms, fn) => {
      const timer = { live: true };
      sleep(ms)
        .then(() => {
          if (timer.live) {
            fn();
          }
        })
        .catch(() => undefined);
      return () => {
        timer.live = false;
      };
    },
    random: () => 0,
    runId: () => '0'.repeat(32),
  };
};

type Holder = {
  readonly child: ChildProcess;
  readonly held: Promise<void>;
  readonly exited: Promise<void>;
};

const hold = (dataDir: string): Holder => {
  const child = spawnTracked(process.execPath, [HOLDER, 'hold', dataDir], {
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const out: string[] = [];
  const exited = new Promise<void>((resolve) => {
    child.once('close', () => {
      resolve();
    });
  });
  const held = new Promise<void>((resolve, reject) => {
    child.once('error', reject);
    exited.then(() => {
      reject(new Error('holder exited before held'));
    }, reject);
    child.stdout?.on('data', (chunk: Buffer) => {
      out.push(chunk.toString('utf8'));
      if (out.join('').includes('held\n')) {
        resolve();
      }
    });
  });
  return { child, held, exited };
};

describe('daemon rebuild', () => {
  const made: string[] = [];
  const children: Holder[] = [];

  afterEach(async () => {
    for (const holder of children.splice(0)) {
      holder.child.kill('SIGKILL');
      await holder.exited;
    }
    for (const dir of made.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it(
    'repair while a child holds daemon.lock exits 2 with store.locked and leaves the state file unchanged',
    async () => {
      const dataDir = mkdtempSync(join(tmpdir(), 'ew-daemon-rebuild-e2e-'));
      made.push(dataDir);
      const created = await openDaemonStore({
        dataDir,
        clock: fakeClock(),
        modules: [],
        log: createStoreLog(),
      });
      expect(created.ok).toBe(true);
      await (created.ok ? created.value.close() : Promise.resolve());
      const state = join(dataDir, 'state-poe2.db');
      const bytesBefore = readFileSync(state);
      const holder = hold(dataDir);
      children.push(holder);
      await holder.held;
      const namesBefore = new Set(readdirSync(dataDir));

      const out: string[] = [];
      const exit = await runRebuild({
        mode: 'repair',
        from: null,
        dataDir,
        modules: [],
        clock: fakeClock(),
        io: { stdout: (line) => out.push(line), stderr: () => undefined },
      });

      expect(exit).toBe(2);
      expect(out).toHaveLength(1);
      expect(out[0]).toMatch(/"exit":2/);
      expect(out[0]).toMatch(
        /"reason":"store-locked: [^"]*daemon\.lock is held by another process/,
      );
      expect(readFileSync(state)).toEqual(bytesBefore);
      expect(new Set(readdirSync(dataDir))).toEqual(namesBefore);
    },
    TEST_TIMEOUT_MS,
  );
});
