// The market_vanishes append (S12b R13): a step of the replay's one transaction (R14). One row per
// (league, listing_id, mod_vector): an id whose row exists, or a repeat inside one call, is skipped.
import { sql } from 'kysely';
import type { LeagueId, ListingId } from '@exile-workbench/contracts';
import { marketWatchDb } from './deferrals.ts';
import type { CheckStep } from './runs.ts';

/** A stranger listing of the source run that a complete same-modVector replay no longer saw, with its source ask. */
export type VanishDraft = {
  readonly listingId: ListingId;
  readonly askAmount: number | null;
  readonly askCurrency: string | null;
  /** The source run's conversion, never a current rate. */
  readonly askChaos: number | null;
  readonly indexed: string | null;
};

export type VanishContext = {
  readonly ts: number;
  readonly league: LeagueId;
  /** Canonical JSON of the shared modVector. */
  readonly modVector: string;
  readonly priorCheckId: number;
};

const ROW_BYTES = 160;

const existsQuery = (league: LeagueId, listingId: ListingId, modVector: string) =>
  marketWatchDb()
    .selectFrom('market_vanishes')
    .select(sql.lit(1).as('one'))
    .where('league', '=', league)
    .where('listing_id', '=', listingId)
    .where('mod_vector', '=', modVector)
    .limit(sql.lit(1))
    .compile();

export const vanishStep = (drafts: readonly VanishDraft[], ctx: VanishContext): CheckStep => ({
  bytes:
    drafts.length * (ROW_BYTES + Buffer.byteLength(ctx.modVector, 'utf8')) +
    Buffer.byteLength(ctx.league, 'utf8'),
  run: (db, checkId) => {
    for (const d of drafts) {
      const exists = existsQuery(ctx.league, d.listingId, ctx.modVector);
      if (db.prepare(exists.sql).get(...exists.parameters) !== undefined) {
        continue;
      }
      const q = marketWatchDb()
        .insertInto('market_vanishes')
        .values({
          ts: ctx.ts,
          league: ctx.league,
          listing_id: d.listingId,
          mod_vector: ctx.modVector,
          prior_check_id: ctx.priorCheckId,
          check_id: checkId,
          ask_amount: d.askAmount,
          ask_currency: d.askCurrency,
          ask_chaos: d.askChaos,
          indexed: d.indexed,
        })
        .compile();
      db.prepare(q.sql).run(...q.parameters);
    }
  },
});
