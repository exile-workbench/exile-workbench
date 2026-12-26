// @layer module. S29 R4: the scan run op over the writer, its vanishes once per listing, an incomplete run alone, and its rollback.
// eslint-disable-next-line no-restricted-imports -- the rollback case closes and reopens a real database file in a temp folder
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import {
  LeagueIdSchema,
  ListingIdSchema,
  QueryIdSchema,
  type ListingId,
} from '@exile-workbench/contracts';
import { FakeMonoClock, FakeWallClock, fakeStoreClocks } from '../../testing/fake-clocks.ts';
import { fullSchemaFolders } from '../../testing/full-schema.ts';
import { MemoryArchive } from '../../testing/memory-archive.ts';
import { migratedMemoryDb } from '../../testing/migrated-db.ts';
import { createAppender } from '../archive/appender.ts';
import type { StoreLogger } from '../deps.ts';
import { applyMigrations } from '../migrations.ts';
import { MUTABLE_TABLES } from '../mutable-tables.ts';
import { guardWriterDb } from '../writer/guarded-db.ts';
import type { SqlOp } from '../writer/ops.ts';
import { createWriter } from '../writer/writer.ts';
import { scanRunOp } from './record.ts';
import type { ScanRunWrite } from './types.ts';

const NOW = Date.UTC(2026, 10, 30, 12, 0, 0);
const LEAGUE = LeagueIdSchema.parse('Mercenaries');
const silent = {
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
} as const satisfies StoreLogger;
const id = (n: number): ListingId => ListingIdSchema.parse(n.toString(16).padStart(64, '0'));

const run = (gone: readonly number[], at = NOW, query = 'q1'): ScanRunWrite => ({
  scannedAtMs: at,
  league: LEAGUE,
  queryId: QueryIdSchema.parse(query),
  asked: 10,
  alive: 10 - gone.length,
  complete: true,
  vanished: gone.map((n) => ({
    listingId: id(n),
    lastSeenAtMs: NOW - n,
    askAmount: n === 1 ? null : n + 0.5,
    askCurrency: n === 1 ? null : 'divine',
  })),
});

const writerOver = (db: Database.Database) => {
  const mono = new FakeMonoClock();
  const clocks = fakeStoreClocks(new FakeWallClock(NOW), mono);
  const appender = createAppender({
    fs: new MemoryArchive(mono),
    clocks,
    logger: silent,
    onResult: () => undefined,
  });
  const writer = createWriter({
    db: guardWriterDb(db, MUTABLE_TABLES),
    appender,
    clocks,
    logger: silent,
  });
  return async (op: SqlOp) => {
    const result = writer.submit(op);
    await mono.advanceAsync(0);
    return result;
  };
};

const rowsOf = (db: Database.Database, table: string): unknown[] =>
  db.prepare(`SELECT * FROM ${table} ORDER BY id`).all();

describe('scan run op', () => {
  it('10 asked 7 alive writes 3 vanishes with their last asks and one complete run, and the same 3 again under that query write 0, and one of them under another query is its own row', async () => {
    const db = migratedMemoryDb(fullSchemaFolders());
    const submit = writerOver(db);
    const first = scanRunOp(run([1, 2, 3]));
    expect((await submit(first)).ok).toBe(true);
    expect(first.result()).toEqual({ runId: 1, vanished: 3 });
    expect(rowsOf(db, 'scan_runs')).toEqual([
      {
        id: 1,
        scanned_at_ms: NOW,
        league: LEAGUE,
        query_id: 'q1',
        asked: 10,
        alive: 7,
        complete: 1,
        error: null,
      },
    ]);
    const vanish = (n: number, ask: number | null) => ({
      id: n,
      vanished_at_ms: NOW,
      league: LEAGUE,
      listing_id: id(n),
      query_id: 'q1',
      scan_run_id: 1,
      last_seen_at_ms: NOW - n,
      ask_amount: ask,
      ask_currency: ask === null ? null : 'divine',
    });
    const three = [vanish(1, null), vanish(2, 2.5), vanish(3, 3.5)];
    expect(rowsOf(db, 'scan_vanishes')).toEqual(three);

    const again = scanRunOp(run([1, 2, 3], NOW + 600_000));
    await submit(again);
    const other = scanRunOp(run([2], NOW + 600_000, 'q2'));
    await submit(other);
    const otherAgain = scanRunOp(run([2], NOW + 1_200_000, 'q2'));
    await submit(otherAgain);
    expect([again, other, otherAgain].map((op) => op.result().vanished)).toEqual([0, 1, 0]);
    expect(rowsOf(db, 'scan_vanishes')).toEqual([
      ...three,
      {
        ...vanish(2, 2.5),
        id: 4,
        vanished_at_ms: NOW + 600_000,
        query_id: 'q2',
        scan_run_id: 3,
      },
    ]);
    expect(rowsOf(db, 'scan_runs')).toHaveLength(4);
  });

  it('an incomplete run writes one complete 0 row with its error and no vanish', async () => {
    const db = migratedMemoryDb(fullSchemaFolders());
    const submit = writerOver(db);
    const op = scanRunOp({
      scannedAtMs: NOW,
      league: LEAGUE,
      queryId: QueryIdSchema.parse('q1'),
      asked: 11,
      alive: 10,
      complete: false,
      error: 'refused budget',
    });
    expect((await submit(op)).ok).toBe(true);
    expect(rowsOf(db, 'scan_runs')).toMatchObject([
      { asked: 11, alive: 10, complete: 0, error: 'refused budget' },
    ]);
    expect(rowsOf(db, 'scan_vanishes')).toEqual([]);
  });

  it('an op whose vanish statement throws leaves no scan_runs and no scan_vanishes row after the file is closed and reopened', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ew-scan-'));
    try {
      const path = join(dir, 'state.db');
      const db = new Database(path);
      expect(applyMigrations(db, fullSchemaFolders(), { nowMs: () => 0, logger: silent }).ok).toBe(
        true,
      );
      const submit = writerOver(db);
      // The second statement throws inside the open transaction: a connection-only trigger.
      db.exec(
        "CREATE TEMP TRIGGER vanish_fails BEFORE INSERT ON scan_vanishes BEGIN SELECT RAISE(ABORT, 'vanish statement failed'); END",
      );
      expect((await submit(scanRunOp(run([1])))).ok).toBe(false);
      db.close();
      const reopened = new Database(path, { readonly: true });
      expect([rowsOf(reopened, 'scan_runs'), rowsOf(reopened, 'scan_vanishes')]).toEqual([[], []]);
      reopened.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
