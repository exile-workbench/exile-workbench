// The market_watch_runs link rows (S12b R12): one append per price_checks row the module wrote, and the newest-first
// read per listing. The append is a step of the pass's one transaction (R14), never an op of its own.
import type Database from 'better-sqlite3';
import { z } from 'zod';
import {
  ListingIdSchema,
  PriceStatusSchema,
  type LeagueId,
  type ListingId,
  type PriceStatus,
  type Result,
} from '@exile-workbench/contracts';
import type { StoreReadError } from '../errors.ts';
import { marketWatchDb } from './deferrals.ts';

/** One part of a pass's transaction: runs with the price_checks row id the pass just wrote. */
export type CheckStep = {
  readonly bytes: number;
  readonly run: (db: Database.Database, checkId: number) => void;
};

/** R19's action at write time, the `verdict` column. */
type VerdictAction = 'silent' | 'thin' | 'overpriced' | 'underpriced' | 'unsold' | 'ok';

type RunKind = 'cold-start' | 'replay';

export type RunLink = {
  readonly checkId: number;
  readonly ts: number;
  readonly kind: RunKind;
  /** Null on a refusal row. */
  readonly status: PriceStatus | null;
  readonly verdict: VerdictAction | null;
};

export type RunDraft = {
  readonly ts: number;
  readonly league: LeagueId;
  readonly listingId: ListingId;
  readonly kind: RunKind;
  readonly status: PriceStatus | null;
  readonly verdict: VerdictAction | null;
};

const ROW_BYTES = 128;

export const runRowStep = (draft: RunDraft): CheckStep => ({
  bytes: ROW_BYTES + Buffer.byteLength(draft.league, 'utf8') + draft.listingId.length,
  run: (db, checkId) => {
    const q = marketWatchDb()
      .insertInto('market_watch_runs')
      .values({
        check_id: checkId,
        ts: draft.ts,
        league: draft.league,
        listing_id: draft.listingId,
        kind: draft.kind,
        status: draft.status,
        verdict: draft.verdict,
      })
      .compile();
    db.prepare(q.sql).run(...q.parameters);
  },
});

const RunRowSchema = z.object({
  check_id: z.number().int(),
  ts: z.number(),
  listing_id: ListingIdSchema,
  kind: z.enum(['cold-start', 'replay']),
  status: PriceStatusSchema.nullable(),
  verdict: z.enum(['silent', 'thin', 'overpriced', 'underpriced', 'unsold', 'ok']).nullable(),
});

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const readError = (detail: string): Result<never, StoreReadError> => ({
  ok: false,
  error: { code: 'store.read', detail },
});

/** Every run of the league per listing, newest first by check_id, one read on the league's index. */
export const newestRuns = (
  readDb: Database.Database,
  league: LeagueId,
): Result<ReadonlyMap<ListingId, readonly RunLink[]>, StoreReadError> => {
  let rows: unknown[];
  try {
    const q = marketWatchDb()
      .selectFrom('market_watch_runs')
      .select(['check_id', 'ts', 'listing_id', 'kind', 'status', 'verdict'])
      .where('league', '=', league)
      .orderBy('listing_id')
      .orderBy('check_id', 'desc')
      .compile();
    rows = readDb.prepare(q.sql).all(...q.parameters);
  } catch (error) {
    return readError(messageOf(error));
  }
  const out = new Map<ListingId, RunLink[]>();
  for (const found of rows) {
    const parsed = RunRowSchema.safeParse(found);
    if (!parsed.success) {
      return readError(`market_watch_runs row unreadable: ${parsed.error.message}`);
    }
    const row = parsed.data;
    const link: RunLink = {
      checkId: row.check_id,
      ts: row.ts,
      kind: row.kind,
      status: row.status,
      verdict: row.verdict,
    };
    const list = out.get(row.listing_id);
    if (list === undefined) {
      out.set(row.listing_id, [link]);
    } else {
      list.push(link);
    }
  }
  return { ok: true, value: out };
};
