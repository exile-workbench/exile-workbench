// @layer unit (in-memory SQLite migrated with every module's folders, the ops run on the guarded writer handle). S12b R7, AC27: the deferral upserts and their read.
import { fileURLToPath } from 'node:url';
import type Database from 'better-sqlite3';
import { describe, expect, it, vi } from 'vitest';
import { LeagueIdSchema, ListingIdSchema } from '@exile-workbench/contracts';
import { fullSchemaFolders } from '../../testing/full-schema.ts';
import { migratedMemoryDb } from '../../testing/migrated-db.ts';
import { checkMutableTables, scanStoreSource } from '../../testing/source-scan.ts';
import type { StoreLogger } from '../deps.ts';
import { MODULE_TABLES } from '../generated/module-tables.ts';
import { MUTABLE_TABLES, STORE_FOLDER_MODULES } from '../mutable-tables.ts';
import { guardWriterDb } from '../writer/guarded-db.ts';
import { judgeStatement } from '../writer/statement-guard.ts';
import { deferOp, deferralsOf, resetOp } from './deferrals.ts';

const NOW = Date.UTC(2026, 9, 31, 12, 0, 0);
const LEAGUE = LeagueIdSchema.parse('Rise of the Abyssal');
const OTHER = LeagueIdSchema.parse('Standard');
const A = ListingIdSchema.parse('listingA');
const B = ListingIdSchema.parse('listingB');
const STORE_SRC = fileURLToPath(new URL('..', import.meta.url));

const logger = (): StoreLogger & { warn: ReturnType<typeof vi.fn<StoreLogger['warn']>> } => ({
  info: vi.fn(),
  warn: vi.fn<StoreLogger['warn']>(),
  error: vi.fn(),
});

const rowsOf = (raw: Database.Database): unknown =>
  raw
    .prepare(
      'SELECT league, listing_id, misses, deferred_until, reason, updated_at FROM market_watch_deferrals ORDER BY league, listing_id',
    )
    .all();

describe('market-watch deferrals', () => {
  it('deferOp inserts misses 1 for a new listing and the given until and reason, a second deferOp sets misses 2, resetOp sets misses 0 and deferred_until 0, a stored misses of -1 reads as 0 with one warn, and deferralsOf answers every row of the league keyed by listing id', () => {
    const raw = migratedMemoryDb(fullSchemaFolders());
    const db = guardWriterDb(raw, MUTABLE_TABLES);

    deferOp({
      league: LEAGUE,
      listingId: A,
      untilMs: NOW + 10,
      reason: 'bank-refused',
      nowMs: NOW,
    }).run(db);
    expect(rowsOf(raw)).toEqual([
      {
        league: LEAGUE,
        listing_id: A,
        misses: 1,
        deferred_until: NOW + 10,
        reason: 'bank-refused',
        updated_at: NOW,
      },
    ]);

    deferOp({
      league: LEAGUE,
      listingId: A,
      untilMs: NOW + 20,
      reason: 'trade-error',
      nowMs: NOW + 1,
    }).run(db);
    expect(rowsOf(raw)).toEqual([
      {
        league: LEAGUE,
        listing_id: A,
        misses: 2,
        deferred_until: NOW + 20,
        reason: 'trade-error',
        updated_at: NOW + 1,
      },
    ]);

    const op = resetOp({ league: LEAGUE, listingId: A, nowMs: NOW + 2 });
    expect(op.kind).toBe('market_watch_deferrals');
    expect(op.bytes).toBeGreaterThan(0);
    op.run(db);
    expect(rowsOf(raw)).toEqual([
      {
        league: LEAGUE,
        listing_id: A,
        misses: 0,
        deferred_until: 0,
        reason: 'trade-error',
        updated_at: NOW + 2,
      },
    ]);

    // A drifted value only a hand write can store: read as 0, logged once.
    raw
      .prepare(
        'INSERT INTO market_watch_deferrals (league, listing_id, misses, deferred_until, reason, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
      )
      .run(LEAGUE, B, -1, NOW + 5, 'thrown', NOW);
    raw
      .prepare(
        'INSERT INTO market_watch_deferrals (league, listing_id, misses, deferred_until, reason, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
      )
      .run(OTHER, A, 3, NOW + 7, 'session', NOW);

    const log = logger();
    const read = deferralsOf(raw, LEAGUE, log);
    expect(read.ok).toBe(true);
    expect(read.ok ? [...read.value.entries()] : []).toEqual([
      [A, { misses: 0, deferredUntil: 0, reason: 'trade-error' }],
      [B, { misses: 0, deferredUntil: NOW + 5, reason: 'thrown' }],
    ]);
    expect(log.warn).toHaveBeenCalledTimes(1);
    expect(log.warn.mock.calls[0]?.[0]).toMatchObject({ listingId: B, misses: -1 });

    raw.close();
    expect(deferralsOf(raw, LEAGUE, log)).toMatchObject({
      ok: false,
      error: { code: 'store.read' },
    });
  });

  it('the store scan finds UPDATE words in meta, jobs, shop-watch, ninja, liquidity, market-watch, stash and builds only, the market-watch hits are on market_watch_deferrals with misses, deferred_until, reason and updated_at, and none on market_watch_runs, market_vanishes or price_checks', () => {
    const scan = scanStoreSource({
      root: STORE_SRC,
      folderModules: STORE_FOLDER_MODULES,
      list: MUTABLE_TABLES,
      moduleTables: MODULE_TABLES,
    });
    expect(scan.failures).toEqual([]);
    expect(new Set(scan.hits.map((hit) => hit.folder))).toEqual(
      new Set([
        'meta',
        'jobs',
        'shop-watch',
        'ninja',
        'liquidity',
        'market-watch',
        'stash',
        // S35 R12: the builds upserts by old id.
        'builds',
      ]),
    );
    expect(
      new Set(scan.hits.filter((hit) => hit.folder === 'market-watch').map((hit) => hit.file)),
    ).toEqual(new Set(['market-watch/deferrals.ts']));

    const entry = MUTABLE_TABLES.find((e) => e.table === 'market_watch_deferrals');
    expect(entry?.set.map((s) => [s.column, s.value])).toEqual([
      ['misses', 'any'],
      ['deferred_until', 'any'],
      ['reason', 'any'],
      ['updated_at', 'any'],
    ]);
    expect(entry?.delete).toBe(false);
    const raw = migratedMemoryDb(fullSchemaFolders());
    expect(checkMutableTables(raw, MUTABLE_TABLES)).toEqual([]);
    raw.close();

    for (const table of ['market_watch_runs', 'market_vanishes', 'price_checks']) {
      expect(
        MUTABLE_TABLES.some((e) => e.table === table),
        table,
      ).toBe(false);
      expect(judgeStatement(`UPDATE "${table}" SET "ts" = ?`, MUTABLE_TABLES).ok, table).toBe(
        false,
      );
    }
    expect(judgeStatement('DELETE FROM "market_watch_deferrals"', MUTABLE_TABLES).ok).toBe(false);
    expect(
      judgeStatement('UPDATE "market_watch_deferrals" SET "listing_id" = ?', MUTABLE_TABLES).ok,
    ).toBe(false);
  });
});
