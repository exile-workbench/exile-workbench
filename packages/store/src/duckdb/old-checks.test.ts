// @layer module. S18 R19-R21: old checks loaded once per row id by the newest exportedAt, and the harvest and old-note picks.
import { describe, expect, it } from 'vitest';
import { fullSchemaDb } from '../../testing/full-schema.ts';
import { wrapReadConnection } from '../read-conn.ts';
import {
  createOldChecks,
  harvestCandidates,
  loadOldChecks,
  oldNoteCandidates,
  oldReplays,
  type OldCheckLine,
  type OldCheckRow,
} from './old-checks.ts';
import { openDuckDb, type GradingDb } from './open.ts';
import { loadSnapshotRows, SNAPSHOT_READS } from './snapshot-rows.ts';

const silent = { info: () => undefined, warn: () => undefined, error: () => undefined } as const;
const clocks = {
  nowMs: () => 0,
  monoMs: () => 0,
  yieldMacrotask: async () => Promise.resolve(),
  setTimeout: () => () => undefined,
} as const;
const HOUR = 3_600_000;

const withTables = async (body: (db: GradingDb) => Promise<void>): Promise<void> => {
  const opened = await openDuckDb({ tempDir: 'unused-no-spill' });
  if (!opened.ok) {
    throw new Error(opened.error.detail);
  }
  const raw = fullSchemaDb();
  try {
    await loadSnapshotRows({
      conn: wrapReadConnection(raw, clocks, silent),
      db: opened.value,
      league: 'Dawn',
    });
    await createOldChecks(opened.value);
    await body(opened.value);
  } finally {
    raw.close();
    opened.value.close();
  }
};

const old = (over: Partial<OldCheckRow> & { readonly id: number }): OldCheckRow => ({
  ts: over.id,
  league: 'Dawn',
  category: 'Rings',
  key: 'k1',
  item: 'Ruby Ring',
  purpose: 'panel',
  listingId: null,
  note: null,
  httpStatus: 200,
  status: 'ok',
  replay: false,
  low: 40,
  rates: { divine: 150, exalted: 1 },
  ...over,
});

const line = (check: OldCheckRow, exportedAt = 1, offset = 0): OldCheckLine => ({
  check,
  exportedAt,
  file: 'f/2026-10-01.jsonl',
  offset,
});

describe('harvestCandidates', () => {
  it('per league and listing the latest non-replay harvest check and the latest snapshot ask at or before it, and one row.id loaded from two lines reads once, the newer exportedAt, then the later file and offset', async () => {
    await withTables(async (db) => {
      const t = 100 * HOUR;
      await loadOldChecks(db, [
        line(old({ id: 1, ts: t - HOUR, purpose: 'harvest', listingId: 'L1' })),
        line(old({ id: 2, ts: t, purpose: 'harvest', listingId: 'L1' })),
        line(old({ id: 3, ts: t + HOUR, purpose: 'harvest', listingId: 'L1', replay: true })),
        line(old({ id: 4, ts: t, purpose: 'harvest', listingId: 'L1', league: 'Standard' })),
        line(old({ id: 5, ts: t, purpose: 'harvest', listingId: 'L2', low: 1 }), 1),
        line(old({ id: 5, ts: t, purpose: 'harvest', listingId: 'L2', low: 2 }), 2, 0),
        line(old({ id: 5, ts: t, purpose: 'harvest', listingId: 'L2', low: 3 }), 2, 10),
        line(old({ id: 6, ts: t, purpose: 'harvest', listingId: 'L3' })),
      ]);
      const columns =
        SNAPSHOT_READS.find((r) => r.table === 'listing_snapshots')?.columns.map((c) => c.name) ??
        [];
      await db.appendRows('s_listing_snapshots', columns, [
        [t - 2 * HOUR, 'L1', 2, 'divine'],
        [t - HOUR, 'L1', 3, 'divine'],
        [t - HOUR / 2, 'L1', null, null],
        [t + 1, 'L1', 9, 'divine'],
        [t, 'L2', 5, 'chaos'],
      ]);
      const rows = await harvestCandidates(db, 'Dawn');
      expect(rows.map((r) => [r.id, r.listingId, r.low, r.askTs, r.askAmount])).toEqual([
        [2, 'L1', 40, t - HOUR, 3],
        [5, 'L2', 3, t, 5],
        [6, 'L3', 40, null, null],
      ]);
      expect(await oldReplays(db, 'Dawn')).toBe(1);
    });
  });
});

describe('oldNoteCandidates', () => {
  it('per old key the largest id with a note and a low, a null key its own row', async () => {
    await withTables(async (db) => {
      await loadOldChecks(db, [
        line(old({ id: 1, note: '~b/o 1 divine' })),
        line(old({ id: 2, note: '~b/o 2 divine' })),
        line(old({ id: 3, note: null })),
        line(old({ id: 4, note: '~b/o 4 divine', low: null })),
        line(old({ id: 5, key: null, note: '~b/o 5 divine' })),
        line(old({ id: 6, key: null, note: '~b/o 6 divine' })),
        line(old({ id: 7, note: '~b/o 7 divine', httpStatus: 500 })),
      ]);
      expect((await oldNoteCandidates(db, 'Dawn')).map((r) => r.id)).toEqual([2, 5, 6]);
    });
  });
});
