// The scanner's read API (S29 R5): a league's vanishes after an instant, oldest first, for the daemon's scannerFor peer.
import type Database from 'better-sqlite3';
import type { CompiledQuery } from 'kysely';
import { z } from 'zod';
import {
  LeagueIdSchema,
  ListingIdSchema,
  QueryIdSchema,
  type LeagueId,
} from '@exile-workbench/contracts';
import { allOf, scannerDb } from './pick.ts';
import type { ScanVanish } from './types.ts';

export const vanishesSinceQuery = (league: string, sinceMs: number): CompiledQuery =>
  scannerDb()
    .selectFrom('scan_vanishes')
    .selectAll()
    .where('league', '=', league)
    .where('vanished_at_ms', '>', sinceMs)
    .orderBy('vanished_at_ms')
    .orderBy('id')
    .compile();

const RowsSchema = z.array(
  z.object({
    vanished_at_ms: z.number(),
    league: LeagueIdSchema,
    listing_id: ListingIdSchema,
    query_id: QueryIdSchema,
    scan_run_id: z.number(),
    last_seen_at_ms: z.number(),
    ask_amount: z.number().nullable(),
    ask_currency: z.string().nullable(),
  }),
);

export const vanishes = (db: Database.Database, league: LeagueId, sinceMs: number): ScanVanish[] =>
  RowsSchema.parse(allOf(db, vanishesSinceQuery(league, sinceMs))).map((row) => ({
    vanishedAtMs: row.vanished_at_ms,
    league: row.league,
    listingId: row.listing_id,
    queryId: row.query_id,
    scanRunId: row.scan_run_id,
    lastSeenAtMs: row.last_seen_at_ms,
    askAmount: row.ask_amount,
    askCurrency: row.ask_currency,
  }));
