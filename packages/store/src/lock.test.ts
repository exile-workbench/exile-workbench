// @layer module. S5 R2: the lock wait is one 10000 ms window for the whole open, the retry after a bad lock moved aside included.
// eslint-disable-next-line no-restricted-imports -- the test builds a temp data dir with a bad daemon.lock in it
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { acquireLockWith, type Attempt, type StoreClock } from './lock.ts';

const LOCK_TIMEOUT_MS = 10_000;
const BAD_AT_MS = 9000;

describe('lock window', () => {
  const made: string[] = [];
  afterEach(() => {
    for (const dir of made.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('a lock held 9000 ms, then a bad file moved aside, then held again waits at most 10000 ms in all', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'ew-store-lock-'));
    made.push(dataDir);
    writeFileSync(join(dataDir, 'daemon.lock'), 'not a database');
    const state = { now: 0, badSeen: false };
    const sleeps: number[] = [];
    const clock: StoreClock = {
      monoMs: () => state.now,
      sleep: async (ms) => {
        sleeps.push(ms);
        state.now += ms;
        await Promise.resolve();
      },
    };
    // Held until 9000 ms, then once not a database, then held by another process again.
    const attemptAt = (): Attempt => {
      if (state.now >= BAD_AT_MS && !state.badSeen) {
        state.badSeen = true;
        return { ok: false, notADatabase: true };
      }
      return { ok: false, busy: true };
    };

    const locked = await acquireLockWith({ dataDir, clock }, attemptAt);

    expect(state.badSeen).toBe(true);
    expect(readdirSync(dataDir).some((name) => name.startsWith('daemon.lock.bad-'))).toBe(true);
    expect(locked.ok ? '' : locked.error.code).toBe('store.locked');
    expect(sleeps.reduce((sum, ms) => sum + ms, 0)).toBeLessThanOrEqual(LOCK_TIMEOUT_MS);
    expect(state.now).toBe(LOCK_TIMEOUT_MS);
  });
});
