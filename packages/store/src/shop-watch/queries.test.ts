// @layer unit. shop-watch reads (S12a R15, R22, R26, AC24) over the full schema in memory, polls written through pollOp.
import type Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { LeagueIdSchema, ListingIdSchema, type ListingId } from '@exile-workbench/contracts';
import { fullSchemaDb } from '../../testing/full-schema.ts';
import {
  BASELINE_SQL,
  LISTED_SQL,
  NEWEST_POLL_SQL,
  OBSERVED_SQL,
  pollOp,
  readJudgeInputs,
  readListings,
  readNewestAsks,
} from './queries.ts';
import type { ShopPollWrite } from './types.ts';

const LEAGUE = LeagueIdSchema.parse('Rise of the Abyssal');
const OTHER = LeagueIdSchema.parse('Standard');
const ACCOUNT = 'Placeholder#0001';
const DetailSchema = z.looseObject({ detail: z.string() });
const id = (text: string): ListingId => ListingIdSchema.parse(text);

type PollOver = Partial<ShopPollWrite['poll']>;

const write = (
  db: Database.Database,
  over: PollOver,
  { ids = [], stamps = [] }: { ids?: readonly string[]; stamps?: ShopPollWrite['stamps'] } = {},
): number | null => {
  const op = pollOp({
    poll: {
      ts: 1_000,
      league: LEAGUE,
      account: ACCOUNT,
      total: 10,
      searched: 10,
      resolved: 0,
      seen: 10,
      searches: 1,
      fetches: 1,
      stopped: null,
      baseline: false,
      delisted: false,
      refusal: null,
      collapseTotal: null,
      collapsePolls: null,
      stamped: stamps.length,
      added: 0,
      stockHash: 'h',
      evidence: '',
      ...over,
    },
    seenIds: ids.map(id),
    stamps,
  });
  db.transaction(() => {
    op.run(db);
  })();
  return op.pollId();
};

const ask = (
  db: Database.Database,
  row: { listingId: string; atMs: number; account: string | null; amount: number },
): void => {
  db.prepare(
    `INSERT INTO my_listing_asks (league, listing_id, at_ms, account, amount, currency, price_type, indexed_at_ms,
      archive_file, archive_offset, archive_length, result_index) VALUES (?, ?, ?, ?, ?, 'exalted', '~price', NULL,
      'f.jsonl', ?, 10, 0)`,
  ).run(LEAGUE, row.listingId, row.atMs, row.account, row.amount, row.atMs);
};

const plan = (db: Database.Database, sql: string): string =>
  db
    .prepare(`EXPLAIN QUERY PLAN ${sql}`)
    .all(LEAGUE, ACCOUNT)
    .map((row) => DetailSchema.parse(row).detail)
    .join('\n');

describe('shop-watch queries', () => {
  it('the judge reads over rows with a counting collapse answer the newest total outside the count as lastObserved and the two newest baselines with prevBaselineTs, and another league reads no baseline', () => {
    const db = fullSchemaDb();
    const first = write(db, { ts: 1_000, total: 300, baseline: true });
    const second = write(db, { ts: 2_000, total: 300, baseline: true });
    write(db, { ts: 3_000, total: 207, seen: 171, refusal: 'incomplete' });
    write(db, { ts: 4_000, total: 56, collapseTotal: 56, collapsePolls: 1, refusal: 'collapse' });
    write(db, { ts: 5_000, total: 53, collapseTotal: 53, collapsePolls: 2, refusal: 'collapse' });

    expect(first).not.toBeNull();
    expect(readJudgeInputs(db, LEAGUE, ACCOUNT)).toEqual({
      baseline: { pollId: second, ts: 2_000, total: 300, delisted: false, prevBaselineTs: 1_000 },
      lastObserved: 207,
      collapse: { total: 53, polls: 2 },
    });
    expect(readJudgeInputs(db, OTHER, ACCOUNT)).toEqual({
      baseline: null,
      lastObserved: null,
      collapse: null,
    });

    // A re-base starts a chain: no prevBaselineTs across it, and the newest poll without a count clears it.
    write(db, { ts: 6_000, total: 53, baseline: true, delisted: true });
    expect(readJudgeInputs(db, LEAGUE, ACCOUNT)).toMatchObject({
      baseline: { ts: 6_000, delisted: true, prevBaselineTs: null },
      lastObserved: 53,
      collapse: null,
    });
    db.close();
  });

  it('each judge read plans as SEARCH on its own index with no SCAN and reads at most 2 rows whatever the count of incomplete polls between', () => {
    const db = fullSchemaDb();
    write(db, { ts: 1_000, baseline: true });
    for (let i = 0; i < 30; i += 1) {
      write(db, {
        ts: 2_000 + i,
        seen: 3,
        refusal: 'incomplete',
        collapseTotal: 5,
        collapsePolls: 1,
      });
    }
    write(db, { ts: 9_000, baseline: true });
    for (const [sql, index] of [
      [BASELINE_SQL, 'shop_polls_baseline'],
      [OBSERVED_SQL, 'shop_polls_observed'],
      [NEWEST_POLL_SQL, 'shop_polls_league_account_id'],
    ] as const) {
      const detail = plan(db, sql);
      expect(detail, index).toContain(`SEARCH shop_polls USING INDEX ${index}`);
      expect(detail, index).not.toMatch(/\bSCAN\b/);
      expect(db.prepare(sql).all(LEAGUE, ACCOUNT).length, index).toBeLessThanOrEqual(2);
    }
    expect(readJudgeInputs(db, LEAGUE, ACCOUNT).baseline).toMatchObject({
      ts: 9_000,
      prevBaselineTs: 1_000,
    });
    const listed = plan(db, LISTED_SQL);
    // An index search either way: the planner may take the primary key's league prefix on a small table.
    expect(listed).toMatch(/^SEARCH my_listings USING /);
    expect(listed).not.toMatch(/\bSCAN\b/);
    db.close();
  });

  it('newestAsks answers the newest row by at_ms then id whose account equals my_listings.account and skips a foreign row', () => {
    const db = fullSchemaDb();
    write(db, { ts: 1_000 }, { ids: ['a1', 'a2'] });
    ask(db, { listingId: 'a1', atMs: 1_000, account: ACCOUNT, amount: 1 });
    ask(db, { listingId: 'a1', atMs: 3_000, account: ACCOUNT, amount: 3 });
    ask(db, { listingId: 'a1', atMs: 3_000, account: ACCOUNT, amount: 4 });
    ask(db, { listingId: 'a1', atMs: 5_000, account: 'Stranger#0002', amount: 9 });
    ask(db, { listingId: 'a2', atMs: 2_000, account: 'Stranger#0002', amount: 7 });
    ask(db, { listingId: 'a3', atMs: 2_000, account: ACCOUNT, amount: 7 });

    const asks = readNewestAsks(db, LEAGUE, [id('a1'), id('a2'), id('a3')]);
    expect([...asks.keys()]).toEqual([id('a1')]);
    expect(asks.get(id('a1'))).toMatchObject({ atMs: 3_000, amount: 4, currency: 'exalted' });
    db.close();
  });

  it('listings with gone false answers the unstamped rows by first_seen_ms then listing_id and gone true every row', () => {
    const db = fullSchemaDb();
    write(db, { ts: 1_000 }, { ids: ['b2', 'b1'] });
    write(db, { ts: 2_000 }, { ids: ['a9', 'b1', 'b2'] });
    write(
      db,
      { ts: 3_000 },
      { ids: ['b1', 'b2'], stamps: [{ listingId: id('a9'), kind: 'vanished' }] },
    );

    const listed = readListings(db, { league: LEAGUE, account: ACCOUNT, gone: false });
    expect(listed.map((l) => l.listingId)).toEqual(['b1', 'b2']);
    expect(listed[0]).toMatchObject({
      firstSeenMs: 1_000,
      lastSeenMs: 3_000,
      goneAtMs: null,
      ask: null,
    });
    const all = readListings(db, { league: LEAGUE, account: ACCOUNT, gone: true });
    expect(all.map((l) => l.listingId)).toEqual(['b1', 'b2', 'a9']);
    expect(all[2]).toMatchObject({ goneAtMs: 3_000, goneKind: 'vanished' });
    db.close();
  });
});
