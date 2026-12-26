// @layer module. The store's export-pg scan, liquidity seed read and archive repair each yield through the
// store clocks' macrotask hop, as the daemon wires them; a plain microtask at any of the three wirings fails here.
import { describe, expect, it, vi } from 'vitest';
import { createTestStore, type TestStore } from '../testing/create-test-store.ts';
import { fullSchemaFolders } from '../testing/full-schema.ts';
import type { StoreLearner } from './liquidity/learn-op.ts';
import type { ParseRun } from './liquidity/rebuild-op.ts';
import { SEED_ROWS_STREAM } from './liquidity/seed-lines.ts';

const NOW = Date.UTC(2026, 11, 11, 12, 0, 0);
const DAY_FILE = '2026-12-01.jsonl';
// A blank line: read as a chunk (one hop), derived into no row.
const BLANK = new TextEncoder().encode('\n');

const learner = {
  keyOf: () => null,
  learn: () => ({ kind: 'reject', ratio: 1, median: 1, run: 1 }),
} as const satisfies StoreLearner;

const parseRun: ParseRun = (row) => ({
  kind: 'consume',
  entry: { checkId: row.id, kind: 'skipped', detail: 'test' },
});

// The paced readers pause 100 ms on the fake mono clock after each hop: advance it until the call settles.
const settle = async <T>(t: TestStore, p: Promise<T>): Promise<T> => {
  const state = { done: false };
  const finish = (): void => {
    state.done = true;
  };
  p.then(finish, finish);
  await vi.waitFor(
    async () => {
      await t.mono.advanceAsync(100);
      expect(state.done).toBe(true);
    },
    { timeout: 4000, interval: 1 },
  );
  return p;
};

/** The hops `run` took through the store clocks. */
const hopsOf = async (t: TestStore, run: () => Promise<unknown>): Promise<number> => {
  const before = t.mono.hops();
  await settle(t, run());
  return t.mono.hops() - before;
};

describe("store clocks' hop", () => {
  it('the export-pg scan yields between chunks through it', async () => {
    const t = createTestStore({ folders: fullSchemaFolders(), now: NOW });
    await settle(t, t.archive.append(`export-pg/build_runs/${DAY_FILE}`, BLANK));

    const hops = await hopsOf(t, async () =>
      t.store.exportPg.scanStream('export-pg/build_runs', () => undefined),
    );

    expect(hops).toBeGreaterThan(0);
  });

  it('the liquidity rebuild reads its seed through it, one hop more than with no seed file', async () => {
    const t = createTestStore({ folders: fullSchemaFolders(), now: NOW });
    const rebuild = async (): Promise<unknown> => t.store.liquidity.rebuild({ learner, parseRun });
    const withoutSeed = await hopsOf(t, rebuild);
    await settle(t, t.archive.append(`${SEED_ROWS_STREAM}/${DAY_FILE}`, BLANK));

    const withSeed = await hopsOf(t, rebuild);

    expect(withSeed).toBeGreaterThan(withoutSeed);
  });

  it('the archive repair yields between chunks through it', async () => {
    const t = createTestStore({ folders: fullSchemaFolders(), now: NOW });
    await settle(t, t.archive.append(`trade-fetch/${DAY_FILE}`, BLANK));

    const hops = await hopsOf(t, async () => t.store.rebuild.repair(null));

    expect(hops).toBeGreaterThan(0);
  });
});
