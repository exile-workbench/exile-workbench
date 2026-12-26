// @layer unit (in-memory SQLite migrated with every module's folders). S12b R13: the market_vanishes append and its one-row-per-vanish skip.
import { describe, expect, it } from 'vitest';
import { LeagueIdSchema, ListingIdSchema } from '@exile-workbench/contracts';
import { fullSchemaFolders } from '../../testing/full-schema.ts';
import { migratedMemoryDb } from '../../testing/migrated-db.ts';
import { MUTABLE_TABLES } from '../mutable-tables.ts';
import { guardWriterDb } from '../writer/guarded-db.ts';
import { vanishStep, type VanishDraft } from './vanishes.ts';

const NOW = Date.UTC(2026, 9, 31, 12, 0, 0);
const LEAGUE = LeagueIdSchema.parse('Rise of the Abyssal');
const X = ListingIdSchema.parse('listingX');
const Z = ListingIdSchema.parse('listingZ');
const MOD_VECTOR = '[{"id":"explicit.stat_1","min":10}]';

const draft = (listingId: VanishDraft['listingId'], askAmount: number): VanishDraft => ({
  listingId,
  askAmount,
  askCurrency: 'exalted',
  askChaos: askAmount * 7,
  indexed: '2026-10-31T10:00:00Z',
});

describe('market vanishes', () => {
  it('insertVanishes appends one row per id with the source ask and indexed, skips an id whose (league, listing_id, mod_vector) row exists, and skips a repeated id inside one call', () => {
    const raw = migratedMemoryDb(fullSchemaFolders());
    const db = guardWriterDb(raw, MUTABLE_TABLES);
    const ctx = { ts: NOW, league: LEAGUE, modVector: MOD_VECTOR, priorCheckId: 3 };

    const first = vanishStep([draft(X, 2), draft(Z, 4), draft(X, 2)], ctx);
    expect(first.bytes).toBeGreaterThan(0);
    first.run(db, 10);
    expect(
      raw
        .prepare(
          'SELECT ts, league, listing_id, mod_vector, prior_check_id, check_id, ask_amount, ask_currency, ask_chaos, indexed FROM market_vanishes ORDER BY id',
        )
        .all(),
    ).toEqual([
      {
        ts: NOW,
        league: LEAGUE,
        listing_id: X,
        mod_vector: MOD_VECTOR,
        prior_check_id: 3,
        check_id: 10,
        ask_amount: 2,
        ask_currency: 'exalted',
        ask_chaos: 14,
        indexed: '2026-10-31T10:00:00Z',
      },
      {
        ts: NOW,
        league: LEAGUE,
        listing_id: Z,
        mod_vector: MOD_VECTOR,
        prior_check_id: 3,
        check_id: 10,
        ask_amount: 4,
        ask_currency: 'exalted',
        ask_chaos: 28,
        indexed: '2026-10-31T10:00:00Z',
      },
    ]);

    // A later replay of the same chain again lacking X writes no second X; another modVector is its own row.
    vanishStep([draft(X, 2)], { ...ctx, ts: NOW + 1, priorCheckId: 10 }).run(db, 11);
    vanishStep([draft(X, 2)], { ...ctx, modVector: '[]', priorCheckId: 10 }).run(db, 12);
    expect(
      raw.prepare('SELECT listing_id, mod_vector, check_id FROM market_vanishes ORDER BY id').all(),
    ).toEqual([
      { listing_id: X, mod_vector: MOD_VECTOR, check_id: 10 },
      { listing_id: Z, mod_vector: MOD_VECTOR, check_id: 10 },
      { listing_id: X, mod_vector: '[]', check_id: 12 },
    ]);
  });
});
