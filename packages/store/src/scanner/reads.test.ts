// @layer unit. S29 R5: the vanishes of a league after an instant, oldest first, as a SEARCH of their index.
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { LeagueIdSchema, ListingIdSchema, type ListingId } from '@exile-workbench/contracts';
import { fullSchemaDb } from '../../testing/full-schema.ts';
import { vanishes, vanishesSinceQuery } from './reads.ts';

const LEAGUE = LeagueIdSchema.parse('Mercenaries');
const id = (n: number): ListingId => ListingIdSchema.parse(n.toString(16).padStart(64, '0'));

describe('scanner vanishes read', () => {
  it('answers the rows vanished after since, oldest first, of that league only', () => {
    const db = fullSchemaDb();
    const insert = db.prepare(
      "INSERT INTO scan_vanishes (vanished_at_ms, league, listing_id, query_id, scan_run_id, last_seen_at_ms, ask_amount, ask_currency) VALUES (?, ?, ?, 'q1', 7, 5, 2.5, 'divine')",
    );
    insert.run(3000, LEAGUE, id(3));
    insert.run(1000, LEAGUE, id(1));
    insert.run(2000, LEAGUE, id(2));
    insert.run(3000, 'Standard', id(4));

    expect(vanishes(db, LEAGUE, 1000)).toEqual(
      [2, 3].map((n) => ({
        vanishedAtMs: n * 1000,
        league: LEAGUE,
        listingId: id(n),
        queryId: 'q1',
        scanRunId: 7,
        lastSeenAtMs: 5,
        askAmount: 2.5,
        askCurrency: 'divine',
      })),
    );
  });

  it('plans as SEARCH using scan_vanishes_league_vanished_at_ms_idx', () => {
    const db = fullSchemaDb();
    const q = vanishesSinceQuery(LEAGUE, 0);
    const plan = db
      .prepare(`EXPLAIN QUERY PLAN ${q.sql}`)
      .all(...q.parameters)
      .map((row) => z.object({ detail: z.string() }).parse(row).detail);
    expect(plan).toHaveLength(1);
    expect(plan[0]).toMatch(
      /^SEARCH scan_vanishes USING .*scan_vanishes_league_vanished_at_ms_idx/,
    );
  });
});
