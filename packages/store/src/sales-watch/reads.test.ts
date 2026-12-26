// @layer unit. S12c R15, R18: the newest stamp per listing and the Sales page by its cursor, each with its query plan.
import type Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { LeagueIdSchema, ListingIdSchema, type ListingId } from '@exile-workbench/contracts';
import { fullSchemaDb } from '../../testing/full-schema.ts';
import { newestStamps, newestStampsQuery, saleKey, salesPage, salesPageQuery } from './reads.ts';

const LEAGUE = LeagueIdSchema.parse('Fate of the Vaal');
const id = (n: number): ListingId => ListingIdSchema.parse(n.toString(16).padStart(64, '0'));

const sale = (db: Database.Database, n: number, at: { soldAt: number; amount?: number }): void => {
  db.prepare(
    `INSERT INTO merchant_sales VALUES (?, ?, ?, ?, 'divine', NULL, NULL, NULL, '{}', 1, 'f', 0, 1, 0)`,
  ).run(LEAGUE, id(n), at.soldAt, at.amount ?? n);
};
const stamp = (db: Database.Database, n: number, soldAt: number): void => {
  db.prepare(`INSERT INTO sold_stamps VALUES (?, ?, ?, 5, '{}')`).run(LEAGUE, id(n), soldAt);
};

const planOf = (db: Database.Database, q: { sql: string; parameters: readonly unknown[] }) =>
  db
    .prepare(`EXPLAIN QUERY PLAN ${q.sql}`)
    .all(...q.parameters)
    .map((row) => z.object({ detail: z.string() }).parse(row).detail);

describe('sales reads', () => {
  it('newestStamps answers per listing the newest sold_stamps row by sold_at with its merchant_sales row, a listing sold twice its second sale, and plans as SEARCH on the primary key with no SCAN', () => {
    const db = fullSchemaDb();
    sale(db, 1, { soldAt: 1000, amount: 3 });
    stamp(db, 1, 1000);
    sale(db, 1, { soldAt: 5000, amount: 4 });
    stamp(db, 1, 5000);
    sale(db, 2, { soldAt: 2000, amount: 7 });
    stamp(db, 2, 2000);
    sale(db, 3, { soldAt: 3000 });
    expect(newestStamps(db, LEAGUE, null)).toEqual([
      {
        listingId: id(1),
        soldAt: 5000,
        stampedAt: 5,
        sale: { amount: 4, currency: 'divine', chaosValue: null, item: '{}' },
      },
      {
        listingId: id(2),
        soldAt: 2000,
        stampedAt: 5,
        sale: { amount: 7, currency: 'divine', chaosValue: null, item: '{}' },
      },
    ]);
    expect(newestStamps(db, LEAGUE, [id(2), id(3)]).map((s) => s.listingId)).toEqual([id(2)]);
    const plan = planOf(db, newestStampsQuery(LEAGUE, null));
    expect(plan.some((line) => /SEARCH s USING PRIMARY KEY/.test(line))).toBe(true);
    expect(plan.some((line) => /SEARCH m USING PRIMARY KEY/.test(line))).toBe(true);
    expect(plan.filter((line) => /SCAN (s|m|sold_stamps|merchant_sales)\b/.test(line))).toEqual([]);
  });

  it('salesPage over 5 rows answers them newest sold_at then listing_id first, limit 2 before the second row cursor answers rows 3 and 4, and plans as SEARCH using merchant_sales_league_sold', () => {
    const db = fullSchemaDb();
    sale(db, 1, { soldAt: 1000 });
    sale(db, 2, { soldAt: 2000 });
    sale(db, 3, { soldAt: 3000 });
    sale(db, 4, { soldAt: 3000 });
    sale(db, 5, { soldAt: 5000 });
    stamp(db, 4, 3000);
    const all = salesPage(db, { league: LEAGUE, before: null, limit: 10 });
    expect(all.rows.map((r) => [r.soldAt, r.listingId])).toEqual([
      [5000, id(5)],
      [3000, id(4)],
      [3000, id(3)],
      [2000, id(2)],
      [1000, id(1)],
    ]);
    expect([...all.stamped]).toEqual([saleKey(3000, id(4))]);
    const second = all.rows[1];
    const page = salesPage(db, {
      league: LEAGUE,
      before: { soldAt: second?.soldAt ?? 0, listingId: second?.listingId ?? id(0) },
      limit: 2,
    });
    expect(page.rows.map((r) => r.listingId)).toEqual([id(3), id(2)]);
    expect(page.stamped.size).toBe(0);
    const plan = planOf(db, salesPageQuery(LEAGUE, { soldAt: 3000, listingId: id(4) }, 2));
    expect(
      plan.some((line) => /SEARCH .*USING .*INDEX merchant_sales_league_sold/.test(line)),
    ).toBe(true);
  });
});
