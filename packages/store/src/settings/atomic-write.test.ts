// @layer module. S5 R22 / AC44: the settings write is tmp, fsync, rename; a kill before the rename leaves the old file whole.
// eslint-disable-next-line no-restricted-imports -- AC44 runs against a real temp data dir (S5 constraints)
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { FakeMonoClock, FakeWallClock, fakeStoreClocks } from '../../testing/fake-clocks.ts';
import type { StoreLogger } from '../deps.ts';
import { nodeSettingsFs, type SettingsFs } from './atomic-write.ts';
import { loadSettings } from './settings.ts';

const OLD_TEXT = '{\n  "v": 1,\n  "pricing": {\n    "minListings": 3\n  }\n}\n';
const RENAME_TRIES = 4;
const RETRY_MS = 50;

// Lets the update's microtasks run until it waits on a timer.
const untilTimer = async (mono: FakeMonoClock): Promise<void> => {
  for (let i = 0; i < 100 && mono.pending() === 0; i += 1) {
    await Promise.resolve();
  }
};

const silentLogger: StoreLogger = { info: () => {}, warn: () => {}, error: () => {} } as const;
const schemas = { pricing: z.object({ minListings: z.number() }) } as const;

describe('settings atomic write', () => {
  const made: string[] = [];
  afterEach(() => {
    for (const dir of made.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('an update killed between the tmp write and the rename leaves the old file whole for the next start', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'ew-store-settings-'));
    made.push(dataDir);
    const file = join(dataDir, 'settings.json');
    writeFileSync(file, OLD_TEXT);
    const renames: string[] = [];
    // The process dies before any rename lands: every rename fails.
    const killedFs: SettingsFs = {
      ...nodeSettingsFs,
      rename: (from) => {
        renames.push(from);
        throw new Error('killed before the rename');
      },
    };
    const mono = new FakeMonoClock();
    const clocks = fakeStoreClocks(new FakeWallClock(), mono);
    const loaded = loadSettings({ dataDir, schemas, fs: killedFs, clocks, logger: silentLogger });
    if (!loaded.ok) {
      throw new Error(loaded.error.detail);
    }

    const pending = loaded.value.update('pricing', { minListings: 9 });
    for (let i = 1; i < RENAME_TRIES; i += 1) {
      await untilTimer(mono);
      await mono.advanceAsync(RETRY_MS);
    }
    const updated = await pending;

    expect(updated.ok ? '' : updated.error.code).toBe('store.write');
    expect(renames).toEqual(Array.from({ length: RENAME_TRIES }, () => `${file}.tmp`));
    expect(existsSync(`${file}.tmp`)).toBe(true);
    expect(readFileSync(file, 'utf8')).toBe(OLD_TEXT);
    expect(loaded.value.read()).toEqual({ v: 1, pricing: { minListings: 3 } });
    const next = loadSettings({
      dataDir,
      schemas,
      fs: nodeSettingsFs,
      clocks,
      logger: silentLogger,
    });
    expect(next.ok ? next.value.read() : next.error).toEqual({ v: 1, pricing: { minListings: 3 } });
  });

  it('a file that is not UTF-8 is refused naming its path once', () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'ew-store-settings-'));
    made.push(dataDir);
    const file = join(dataDir, 'settings.json');
    writeFileSync(file, Buffer.from([0x7b, 0xe9, 0x7d]));
    const clocks = fakeStoreClocks(new FakeWallClock(), new FakeMonoClock());

    const loaded = loadSettings({
      dataDir,
      schemas,
      fs: nodeSettingsFs,
      clocks,
      logger: silentLogger,
    });

    const detail = loaded.ok ? '' : loaded.error.detail;
    expect(detail).toContain('not valid UTF-8');
    expect(detail.split(file)).toHaveLength(2);
  });
});
