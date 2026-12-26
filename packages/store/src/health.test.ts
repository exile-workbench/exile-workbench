// @layer unit. S5 R21, AC42, AC43: the writable check (batch retry, free bytes, probe append) and health() from memory only.
import { describe, expect, it } from 'vitest';
import { FakeMonoClock, FakeWallClock, fakeStoreClocks } from '../testing/fake-clocks.ts';
import { MemoryArchive } from '../testing/memory-archive.ts';
import { M1_FOLDERS, migratedMemoryDb } from '../testing/migrated-db.ts';
import { createAppender } from './archive/appender.ts';
import { createReader } from './archive/reader.ts';
import type { StoreLogger } from './deps.ts';
import { createHealth, type Health } from './health.ts';
import { wrapReadConnection } from './read-conn.ts';
import { createWriter, type Writer } from './writer/writer.ts';

const NOON_26 = Date.UTC(2026, 9, 26, 12, 0, 0);
const ONE_MB = 1_048_576;
const ONE_GB = 1_073_741_824;
const STATE_FILE = 'state/state-poe2.db';
const HEALTH_CALLS = 1000;
const silent = {
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
} as const satisfies StoreLogger;

const MICROTASK_TRIES = 200;

const never = (): AbortSignal => new AbortController().signal;

// The timer's refresh awaits the fake file system: let its microtasks run.
const until = async (done: () => boolean): Promise<void> => {
  for (let i = 0; i < MICROTASK_TRIES && !done(); i += 1) {
    await Promise.resolve();
  }
};

type Harness = {
  readonly fs: MemoryArchive;
  readonly wall: FakeWallClock;
  readonly mono: FakeMonoClock;
  readonly writer: Writer;
  readonly health: Health;
  readonly statCalls: () => number;
  readonly failAppend: () => Promise<void>;
};

const harness = async (): Promise<Harness> => {
  const wall = new FakeWallClock(NOON_26);
  const mono = new FakeMonoClock();
  const clocks = fakeStoreClocks(wall, mono);
  const fs = new MemoryArchive(mono);
  const db = migratedMemoryDb(M1_FOLDERS);
  let writer: Writer | null = null;
  const appender = createAppender({
    fs,
    clocks,
    logger: silent,
    onResult: (ok, detail) => writer?.noteAppend(ok, detail),
  });
  writer = createWriter({ db, appender, clocks, logger: silent });
  const reader = createReader({ fs, logger: silent });
  const readConn = wrapReadConnection(db, clocks, silent);
  // The fake state file: statBytes reads its size through the fake file system, so a call shows in counts().
  await fs.append(STATE_FILE, new Uint8Array(4096));
  let statCalls = 0;
  const health = createHealth({
    writer,
    appender,
    reader,
    readConn,
    fs,
    meta: () => ({ stored: 0, failed: 0, lastError: null }),
    statBytes: async () => {
      statCalls += 1;
      return (await fs.stat(STATE_FILE)).size;
    },
    path: 'C:/data/state-poe2.db',
    cleanStart: true,
    clocks,
    logger: silent,
  });
  const failAppend = async (): Promise<void> => {
    fs.inject.enospc(1);
    const appended = await appender.append('ninja', '{"v":1}', never());
    expect(appended.ok).toBe(false);
  };
  return { fs, wall, mono, writer, health, statCalls: () => statCalls, failAppend };
};

describe('store health', () => {
  it('writable false with 1 MB free answers false, 1 GB free with a good probe answers true and clears writable, 1 GB free with a failed probe answers false', async () => {
    const low = await harness();
    await low.failAppend();
    expect(low.health.health().writable).toBe(false);
    low.fs.inject.freeBytes(ONE_MB);
    expect(await low.health.writableCheck(never())).toBe(false);
    expect(low.health.health().writable).toBe(false);

    const good = await harness();
    await good.failAppend();
    good.fs.inject.freeBytes(ONE_GB);
    expect(await good.health.writableCheck(never())).toBe(true);
    expect(good.health.health().writable).toBe(true);
    expect(good.fs.bytesOf('store-probe/2026-10-26.jsonl')).toBeDefined();

    const failed = await harness();
    await failed.failAppend();
    failed.fs.inject.freeBytes(ONE_GB);
    failed.fs.inject.enospc(1);
    expect(await failed.health.writableCheck(never())).toBe(false);
    expect(failed.health.health().writable).toBe(false);
  });

  it('after a lone durable SQLITE_FULL, 1 MB free answers false and writable stays false, 1 GB free with a good probe answers true and clears it', async () => {
    const full = (): void => {
      throw Object.assign(new Error('database or disk is full'), { code: 'SQLITE_FULL' });
    };
    const durableFull = async (h: Harness): Promise<void> => {
      const settled = h.writer.submitDurable({
        kind: 'meta.putDurable',
        bytes: 1,
        row: {},
        durable: true,
        run: full,
      });
      await h.mono.advanceAsync(0);
      expect((await settled).ok).toBe(false);
      expect(h.health.health().writable).toBe(false);
    };

    const low = await harness();
    await durableFull(low);
    low.fs.inject.freeBytes(ONE_MB);
    expect(await low.health.writableCheck(never())).toBe(false);
    expect(low.health.health().writable).toBe(false);

    const good = await harness();
    await durableFull(good);
    good.fs.inject.freeBytes(ONE_GB);
    expect(await good.health.writableCheck(never())).toBe(true);
    expect(good.health.health().writable).toBe(true);
  });

  it('writable true answers true with no probe append and no free-space read', async () => {
    const h = await harness();
    const before = h.fs.counts().appends;
    h.fs.inject.freeBytes(ONE_MB);

    expect(await h.health.writableCheck(never())).toBe(true);
    expect(h.fs.counts().appends).toBe(before);
  });

  it('1000 health calls cause 0 file system reads', async () => {
    const h = await harness();
    await h.mono.advanceAsync(0);
    const fsBefore = h.fs.counts();
    const statsBefore = h.statCalls();

    for (let i = 0; i < HEALTH_CALLS; i += 1) {
      h.health.health();
    }

    expect(h.fs.counts()).toEqual(fsBefore);
    expect(h.fs.counts().reads).toBe(0);
    expect(h.statCalls()).toBe(statsBefore);
  });

  it('bytes and checkedAtMs refresh every 30000 ms of monotonic time and on refreshBytes, never inside health()', async () => {
    const h = await harness();
    await h.health.refreshBytes();
    expect(h.health.health()).toMatchObject({ bytes: 4096, checkedAtMs: NOON_26, reachable: true });

    await h.fs.append(STATE_FILE, new Uint8Array(1024));
    h.wall.advance(5000);
    await h.mono.advanceAsync(29_999);
    expect(h.health.health().bytes).toBe(4096);
    await h.mono.advanceAsync(1);
    await until(() => h.health.health().bytes === 5120);
    expect(h.health.health()).toMatchObject({ bytes: 5120, checkedAtMs: NOON_26 + 5000 });

    await h.fs.append(STATE_FILE, new Uint8Array(1024));
    await h.health.refreshBytes();
    expect(h.health.health().bytes).toBe(6144);
    h.health.close();
    expect(h.mono.pending()).toBe(0);
  });
});
