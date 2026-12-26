// @layer unit. S29 R2: the pick over the full schema, its window, origins, order and listings, and its query plan.
import type Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { LeagueIdSchema, ListingIdSchema, type ListingId } from '@exile-workbench/contracts';
import { fullSchemaDb } from '../../testing/full-schema.ts';
import { pickQueries, pickQuery } from './pick.ts';
import type { PickInput } from './types.ts';

const NOW = Date.UTC(2026, 10, 30, 12, 0, 0);
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const LEAGUE = LeagueIdSchema.parse('Mercenaries');
const id = (n: number): ListingId => ListingIdSchema.parse(n.toString(16).padStart(64, '0'));
const input: PickInput = {
  league: LEAGUE,
  fromTs: NOW - 48 * HOUR,
  toTs: NOW - 30 * MINUTE,
  limit: 3,
  perQuery: 10,
  ownAccounts: [],
} as const;

const snapshot = (
  db: Database.Database,
  o: {
    readonly q: string | null;
    readonly id: number;
    readonly ts: number;
    readonly index?: number;
    readonly origin?: string;
    readonly league?: string;
    readonly ask?: number;
    readonly account?: string;
  },
): void => {
  db.prepare(
    `INSERT INTO listing_snapshots (ts, league, listing_id, query_id, origin, price_amount, price_currency, account_name, flags, mod_lines, archive_file, archive_offset, archive_length, result_index) VALUES (?, ?, ?, ?, ?, ?, 'divine', ?, '{}', '[]', 'f', 0, 1, ?)`,
  ).run(
    ...[o.ts, o.league ?? LEAGUE, id(o.id), o.q, o.origin ?? 'overlay', o.ask ?? 1],
    ...[o.account ?? null, o.index ?? 0],
  );
};

const scanned = (db: Database.Database, q: string, ts: number): void => {
  db.prepare(
    'INSERT INTO scan_runs (scanned_at_ms, league, query_id, asked, alive, complete) VALUES (?, ?, ?, 1, 1, 1)',
  ).run(ts, LEAGUE, q);
};

describe('scanner pick store', () => {
  it('of ids first seen 20 min, 1 h, 3 h, 47 h and 49 h ago, a shop-watch-poe1, a scanner-poe1 and an export-pg first row, later scanner rows on the 47 h id and a run of the 3 h id, it picks the 47 h, 1 h and 3 h ids in that order', () => {
    const db = fullSchemaDb();
    snapshot(db, { q: 'm20', id: 1, ts: NOW - 20 * MINUTE });
    snapshot(db, { q: 'h1', id: 2, ts: NOW - HOUR });
    snapshot(db, { q: 'h3', id: 3, ts: NOW - 3 * HOUR });
    snapshot(db, { q: 'h47', id: 4, ts: NOW - 47 * HOUR });
    snapshot(db, { q: 'h47', id: 4, ts: NOW - HOUR, origin: 'scanner-poe1', ask: 9 });
    snapshot(db, { q: 'h49', id: 5, ts: NOW - 49 * HOUR });
    snapshot(db, { q: 'h49', id: 5, ts: NOW - 2 * HOUR });
    snapshot(db, { q: 'shop', id: 6, ts: NOW - 2 * HOUR, origin: 'shop-watch-poe1' });
    snapshot(db, { q: 'scan', id: 7, ts: NOW - 2 * HOUR, origin: 'scanner-poe1' });
    snapshot(db, { q: 'old', id: 8, ts: NOW - 2 * HOUR, origin: 'export-pg' });
    snapshot(db, { q: 'other', id: 9, ts: NOW - 2 * HOUR, league: 'Standard' });
    snapshot(db, { q: null, id: 10, ts: NOW - 2 * HOUR });
    scanned(db, 'h3', NOW - HOUR);

    const picked = pickQueries(db, input);

    expect(picked).toEqual([
      {
        queryId: 'h47',
        firstTs: NOW - 47 * HOUR,
        lastScanTs: null,
        listings: [
          { listingId: id(4), lastSeenAtMs: NOW - HOUR, askAmount: 9, askCurrency: 'divine' },
        ],
      },
      {
        queryId: 'h1',
        firstTs: NOW - HOUR,
        lastScanTs: null,
        listings: [
          { listingId: id(2), lastSeenAtMs: NOW - HOUR, askAmount: 1, askCurrency: 'divine' },
        ],
      },
      {
        queryId: 'h3',
        firstTs: NOW - 3 * HOUR,
        lastScanTs: NOW - HOUR,
        listings: [
          { listingId: id(3), lastSeenAtMs: NOW - 3 * HOUR, askAmount: 1, askCurrency: 'divine' },
        ],
      },
    ]);
  });

  it('of five queries the 3 scanned longest ago are picked, and the window holds both its ends', () => {
    const db = fullSchemaDb();
    for (const n of [1, 2, 3, 4, 5]) {
      snapshot(db, { q: `q${String(n)}`, id: n, ts: NOW - n * HOUR });
      scanned(db, `q${String(n)}`, NOW - 40 * MINUTE + n);
    }
    expect(pickQueries(db, input).map((q) => q.queryId)).toEqual(['q1', 'q2', 'q3']);

    const edges = fullSchemaDb();
    snapshot(edges, { q: 'young', id: 1, ts: input.toTs + 1 });
    snapshot(edges, { q: 'first', id: 2, ts: input.fromTs });
    snapshot(edges, { q: 'last', id: 3, ts: input.toTs });
    snapshot(edges, { q: 'old', id: 4, ts: input.fromTs - 1 });
    expect(pickQueries(edges, input).map((q) => q.queryId)).toEqual(['first', 'last']);
  });

  it('a query of 14 listings gives its 10 of the lowest result index, each once', () => {
    const db = fullSchemaDb();
    for (let n = 0; n < 14; n += 1) {
      snapshot(db, { q: 'wide', id: n + 1, ts: NOW - 2 * HOUR, index: 13 - n });
    }
    snapshot(db, { q: 'wide', id: 14, ts: NOW - HOUR, index: 0 });
    const [wide] = pickQueries(db, input);
    expect(wide?.listings.map((l) => l.listingId)).toEqual(
      [14, 13, 12, 11, 10, 9, 8, 7, 6, 5].map(id),
    );
  });

  it("an own account's listings are never picked, whatever the case of their name, the 10 are strangers', and a query of own listings only takes no slot", () => {
    const db = fullSchemaDb();
    snapshot(db, { q: 'mixed', id: 1, ts: NOW - 2 * HOUR, index: 0, account: 'Seller1#0001' });
    for (let n = 1; n <= 10; n += 1) {
      const account = n === 1 ? {} : { account: 'Stranger#0002' };
      snapshot(db, { q: 'mixed', id: n + 1, ts: NOW - 2 * HOUR, index: n, ...account });
    }
    snapshot(db, { q: 'mine', id: 20, ts: NOW - 3 * HOUR, account: 'SELLER1#0001' });
    const picked = (ownAccounts: readonly string[], limit = 3) =>
      pickQueries(db, { ...input, limit, ownAccounts }).map((q) => [
        q.queryId,
        ...q.listings.map((l) => l.listingId),
      ]);
    const strangers = ['mixed', ...[2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map(id)];
    expect(picked(['', 'seller1#0001'], 1)).toEqual([strangers]);
    expect(picked(['Seller1#0001'])).toEqual([strangers]);
    // The control: with no own account named every listing is a candidate.
    expect(picked([])).toEqual([
      ['mine', id(20)],
      ['mixed', ...[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(id)],
    ]);
    expect(picked(['Stranger#0002'])[1]).toEqual(['mixed', id(1), id(2)]);
  });

  it('plans scan_runs as a SEARCH of its index and reads the league of listing_snapshots once, every later read bound to a picked query or listing', () => {
    const db = fullSchemaDb();
    const q = pickQuery(input);
    const plan = db
      .prepare(`EXPLAIN QUERY PLAN ${q.sql}`)
      .all(...q.parameters)
      .map((row) => z.object({ detail: z.string() }).parse(row).detail);
    expect(
      plan.some((line) =>
        /SEARCH r USING .*scan_runs_league_query_id_scanned_at_ms_idx/.test(line),
      ),
    ).toBe(true);
    // One pass over the league finds each query's first row; every other read of the table is bound to a picked query.
    const passes = plan.filter((line) => line.includes('INDEX listing_snapshots_'));
    expect(
      passes.map((line) => `${line.split(' ')[1] ?? ''}: ${line.slice(line.indexOf('('))}`),
    ).toEqual([
      'listing_snapshots: (league=? AND query_id>?)',
      'x: (league=? AND query_id=?)',
      's: (league=? AND query_id=?)',
      'm: (league=? AND listing_id=?)',
    ]);
  });
});
