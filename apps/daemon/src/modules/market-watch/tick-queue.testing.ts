// Test support: the listings and source rows a market-watch tick's queue holds.
import {
  LeagueIdSchema,
  ListingIdSchema,
  PRICE_RUN_VERSION,
  type LeagueId,
  type ListingId,
} from '@exile-workbench/contracts';
import type { CheckRow, OwnListing } from '@exile-workbench/store';
import { sourceRun } from './market-watch-fakes.ts';

export const queueLeague = (): LeagueId => LeagueIdSchema.parse('Forbidden Rites');
export const NOW = 1_793_016_000_000;
export const id = (n: number): ListingId =>
  ListingIdSchema.parse(`mine${String(n).padStart(4, '0')}`);

export const listing = (n: number): OwnListing => ({
  league: queueLeague(),
  listingId: id(n),
  account: 'Owner#0001',
  firstSeenMs: NOW - 10_000_000 + n,
  lastSeenMs: NOW,
  goneAtMs: null,
  goneKind: null,
  ask: {
    atMs: NOW,
    amount: 9,
    currency: 'exalted',
    priceType: '~price',
    indexedAtMs: NOW,
    archive: { file: 'f', offset: 0, length: 1 },
    resultIndex: 0,
  },
});

/** A stored replayable run row: pickSource answers replay over it. */
export const sourceRow = (checkId: number): CheckRow => ({
  id: checkId,
  ts: NOW - 300_000_000,
  kind: 'run',
  answer: JSON.stringify(sourceRun([])),
  answerV: PRICE_RUN_VERSION,
  status: 'ok',
  itemText: '{}',
  itemHash: 'h',
  rung0Hash: 'r',
  category: 'ring',
  refusal: null,
  rulesV: 1,
  ownKey: 'k',
});
