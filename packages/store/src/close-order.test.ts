// @layer unit. S9 AC52, R29: close stops the tail repair first, before the writer drain and the close checkpoint.
import { describe, expect, it, vi } from 'vitest';
import { FakeMonoClock, FakeWallClock, fakeStoreClocks } from '../testing/fake-clocks.ts';
import { M1_FOLDERS, migratedMemoryDb } from '../testing/migrated-db.ts';
import { createClose } from './close.ts';
import type { StoreLogger } from './deps.ts';

const silent = {
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
} as const satisfies StoreLogger;

describe('store close order', () => {
  it('close calls stopTail once, before the writer drain and before the wal_checkpoint(TRUNCATE)', async () => {
    const db = migratedMemoryDb(M1_FOLDERS);
    const stopTail = vi.fn<() => void>();
    const drain = vi.fn(async () => Promise.resolve());
    const pragma = vi.spyOn(db, 'pragma');
    const close = createClose({
      refuse: () => undefined,
      stopReads: async () => Promise.resolve(),
      stopTail,
      appendsSettled: async () => Promise.resolve(),
      writer: {
        drain,
        retryNow: async () => Promise.resolve(),
        state: () => ({
          writable: true,
          lastWriteError: null,
          queued: 0,
          rejected: 0,
          refusedOps: 0,
        }),
      },
      meta: { closeFlush: async () => Promise.resolve(), abandonPending: () => 0 },
      markClean: async () => Promise.resolve(),
      health: { refreshBytes: async () => Promise.resolve(), close: () => undefined },
      quickCheck: null,
      appender: { close: async () => Promise.resolve() },
      db,
      readConn: { close: () => undefined, timed: (_name, run) => run(db) },
      clocks: fakeStoreClocks(new FakeWallClock(0), new FakeMonoClock()),
      logger: silent,
    });

    await close();

    const checkpoint = pragma.mock.calls.findIndex(
      ([source]) => source === 'wal_checkpoint(TRUNCATE)',
    );
    expect(stopTail).toHaveBeenCalledOnce();
    expect(drain).toHaveBeenCalled();
    expect(checkpoint).not.toBe(-1);
    const tailAt = stopTail.mock.invocationCallOrder[0] ?? Number.POSITIVE_INFINITY;
    expect(tailAt).toBeLessThan(drain.mock.invocationCallOrder[0] ?? 0);
    expect(tailAt).toBeLessThan(pragma.mock.invocationCallOrder[checkpoint] ?? 0);
  });
});
