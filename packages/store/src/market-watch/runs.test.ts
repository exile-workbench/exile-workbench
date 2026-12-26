// @layer unit (in-memory SQLite migrated with every module's folders). S12b R12: the market_watch_runs link row and its newest-first read.
import { describe, expect, it } from 'vitest';
import { LeagueIdSchema, ListingIdSchema } from '@exile-workbench/contracts';
import { fullSchemaFolders } from '../../testing/full-schema.ts';
import { migratedMemoryDb } from '../../testing/migrated-db.ts';
import { MUTABLE_TABLES } from '../mutable-tables.ts';
import { guardWriterDb } from '../writer/guarded-db.ts';
import { newestRuns, runRowStep } from './runs.ts';

const NOW = Date.UTC(2026, 9, 31, 12, 0, 0);
const LEAGUE = LeagueIdSchema.parse('Rise of the Abyssal');
const OTHER = LeagueIdSchema.parse('Standard');
const A = ListingIdSchema.parse('listingA');
const B = ListingIdSchema.parse('listingB');

describe('market-watch runs', () => {
  it('insertRunRow writes one row with the handed check id, kind replay or cold-start, a null status on a refusal, and newestRuns answers per listing its runs newest first by check_id', () => {
    const raw = migratedMemoryDb(fullSchemaFolders());
    const db = guardWriterDb(raw, MUTABLE_TABLES);

    const cold = runRowStep({
      ts: NOW,
      league: LEAGUE,
      listingId: A,
      kind: 'cold-start',
      status: null,
      verdict: null,
    });
    expect(cold.bytes).toBeGreaterThan(0);
    cold.run(db, 7);
    expect(raw.prepare('SELECT * FROM market_watch_runs').all()).toEqual([
      {
        check_id: 7,
        ts: NOW,
        league: LEAGUE,
        listing_id: A,
        kind: 'cold-start',
        status: null,
        verdict: null,
      },
    ]);

    runRowStep({
      ts: NOW + 10,
      league: LEAGUE,
      listingId: A,
      kind: 'replay',
      status: 'ok',
      verdict: 'overpriced',
    }).run(db, 12);
    runRowStep({
      ts: NOW + 5,
      league: LEAGUE,
      listingId: B,
      kind: 'cold-start',
      status: 'no-market',
      verdict: 'silent',
    }).run(db, 9);
    runRowStep({
      ts: NOW + 20,
      league: OTHER,
      listingId: A,
      kind: 'replay',
      status: 'ok',
      verdict: 'ok',
    }).run(db, 30);

    const read = newestRuns(raw, LEAGUE);
    expect(read.ok).toBe(true);
    const runs = read.ok ? read.value : new Map();
    expect([...runs.keys()]).toEqual([A, B]);
    expect(runs.get(A)).toEqual([
      { checkId: 12, ts: NOW + 10, kind: 'replay', status: 'ok', verdict: 'overpriced' },
      { checkId: 7, ts: NOW, kind: 'cold-start', status: null, verdict: null },
    ]);
    expect(runs.get(B)).toEqual([
      { checkId: 9, ts: NOW + 5, kind: 'cold-start', status: 'no-market', verdict: 'silent' },
    ]);

    raw.close();
    expect(newestRuns(raw, LEAGUE)).toMatchObject({ ok: false, error: { code: 'store.read' } });
  });
});
