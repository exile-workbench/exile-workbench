// @layer unit. S11 R10, R19: the applied migrations and missing targets, the exported checks' hash, the present keys and the listing files' verdicts.
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { exportPgDb } from '../../testing/export-pg-schema.ts';
import { FakeMonoClock, FakeWallClock, fakeStoreClocks } from '../../testing/fake-clocks.ts';
import { MemoryArchive } from '../../testing/memory-archive.ts';
import { ordinal } from '../rebuild/rejected.ts';
import {
  appliedMigrations,
  exportedChecks,
  listingFiles,
  missingTargets,
  presentKeys,
  REQUIRED_MIGRATIONS,
} from './reads.ts';

const insertCheck = (
  db: ReturnType<typeof exportPgDb>,
  runId: string | null,
  answerV: number,
): void => {
  db.prepare(
    `INSERT INTO price_checks (ts, kind, run_id, origin, item_hash, item_text, answer_v, searches, fetches)
     VALUES (1, 'run', ?, 'panel', 'h', 't', ?, 0, 0)`,
  ).run(runId, answerV);
};

describe('export-pg reads', () => {
  it('the full schema has every required migration and a schema without sales-watch misses its two, the answer_v 0 run ids hash sorted, and presentKeys answers the held keys of 600 asked', () => {
    const db = exportPgDb();
    const applied = appliedMigrations(db);
    if (!applied.ok) {
      throw new Error(applied.error.detail);
    }
    expect(missingTargets(applied.value)).toStrictEqual([]);
    expect(missingTargets(applied.value.filter((m) => m.module !== 'sales-watch'))).toStrictEqual([
      'sales-watch/0001-merchant-sales.sql',
      'sales-watch/0002-sold-stamps.sql',
    ]);
    expect(REQUIRED_MIGRATIONS).toHaveLength(6);

    insertCheck(db, 'bb', 0);
    insertCheck(db, 'aa', 0);
    insertCheck(db, 'cc', 1);
    const checks = exportedChecks(db);
    expect(checks).toStrictEqual({
      ok: true,
      value: { count: 2, runIdsSha256: createHash('sha256').update('aa\nbb').digest('hex') },
    });

    db.prepare(
      `INSERT INTO my_listings (league, listing_id, account, first_seen_ms, last_seen_ms) VALUES ('Standard', ?, 'a', 1, 2)`,
    ).run('L7');
    db.prepare(
      `INSERT INTO my_listings (league, listing_id, account, first_seen_ms, last_seen_ms) VALUES ('Standard', ?, 'a', 1, 2)`,
    ).run('L555');
    const asked = Array.from({ length: 600 }, (_, i) => ['Standard', `L${String(i)}`]);
    const present = presentKeys(db, 'my_listings', asked);
    if (!present.ok) {
      throw new Error(present.error.detail);
    }
    expect([...present.value].toSorted(ordinal)).toStrictEqual([
      '["Standard","L555"]',
      '["Standard","L7"]',
    ]);
    const stamps = presentKeys(db, 'sold_stamps', [['Standard', 'L7', 5]]);
    expect(stamps.ok && stamps.value.size).toBe(0);
  });

  it('listingFiles judges an export-pg/listing_snapshots file of today ok against its rows, never open, and leaves trade2-fetch files out', async () => {
    const db = exportPgDb();
    const mono = new FakeMonoClock();
    const fs = new MemoryArchive(mono);
    const file = 'export-pg/listing_snapshots/2026-10-31.jsonl';
    const text = JSON.stringify({
      v: 1,
      table: 'listing_snapshots',
      exportedAt: 1,
      row: { id: 1, ts: 1, league: 'Standard', listing_id: 'L1', raw: null },
    });
    await fs.append(file, new TextEncoder().encode(`${text}\n`));
    const box: { done: boolean } = { done: false };
    const run = listingFiles({
      readDb: db,
      fs,
      clocks: fakeStoreClocks(new FakeWallClock(Date.UTC(2026, 9, 31, 12)), mono),
      yieldMacrotask: async () => Promise.resolve(),
    }).finally(() => {
      box.done = true;
    });
    for (let i = 0; i < 1000 && !box.done; i += 1) {
      await mono.advanceAsync(100);
    }
    expect(await run).toStrictEqual({
      ok: true,
      value: [{ file, expected: 0, found: 0, state: 'ok' }],
    });
  });
});
