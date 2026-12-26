// @layer unit (hand-built fakes of the peer and the stores). S12b R1, R22: the shop through the peer, the rows through the price store API.
import { describe, expect, it } from 'vitest';
import { LeagueIdSchema, ListingIdSchema, type Result } from '@exile-workbench/contracts';
import type {
  CheckRow,
  MarketWatchStore,
  OwnListing,
  QueueView,
  StoreReadError,
} from '@exile-workbench/store';
import { marketWatchPorts, type MarketWatchCtx } from './store-adapter.ts';

const LEAGUE = LeagueIdSchema.parse('Rise of the Abyssal');
const A = ListingIdSchema.parse('listingA');
const B = ListingIdSchema.parse('listingB');

const listing = (listingId: typeof A, goneAtMs: number | null): OwnListing => ({
  league: LEAGUE,
  listingId,
  account: 'Owner#0001',
  firstSeenMs: 1,
  lastSeenMs: 2,
  goneAtMs,
  goneKind: goneAtMs === null ? null : 'vanished',
  ask: null,
});

const checkRow = (id: number): CheckRow => ({
  id,
  ts: id,
  kind: 'run',
  answer: null,
  answerV: 1,
  status: 'ok',
  itemText: 'x',
  itemHash: 'h',
  rung0Hash: null,
  category: null,
  refusal: null,
  rulesV: 1,
  ownKey: 'k',
});

const readErr: Result<never, StoreReadError> = {
  ok: false,
  error: { code: 'store.read', detail: 'disk gone' },
} as const;

const view: QueueView = {
  lastAskedAt: () => 0,
  newestRun: () => null,
  runs: (id) =>
    id === A
      ? [
          { checkId: 9, ts: 9, kind: 'replay', status: 'ok', verdict: 'ok' },
          { checkId: 4, ts: 4, kind: 'cold-start', status: 'ok', verdict: 'ok' },
        ]
      : [],
  deferral: () => null,
} as const;

const ctxOf = (o: {
  readonly failing?: boolean;
  readonly asked?: number[][];
  readonly sales?: MarketWatchCtx['salesWatch'];
}): MarketWatchCtx => ({
  shopWatch: {
    account: () => 'Owner#0001',
    listings: (_league, { gone }) => {
      if (o.failing === true) {
        return readErr;
      }
      return { ok: true, value: gone ? [listing(A, null), listing(B, 5)] : [listing(A, null)] };
    },
  },
  marketWatch: {
    queueView: () => ({ ok: true, value: view }),
    defer: async () => Promise.resolve({ ok: true, value: undefined }),
    passTail: () => ({ bytes: 0, run: () => undefined }),
  } satisfies MarketWatchStore,
  pricing: {
    checksByIds: (ids) => {
      o.asked?.push([...ids]);
      return { ok: true, value: ids.map(checkRow).toReversed() };
    },
    recordMarketWatchRun: async () => Promise.resolve({ ok: true, value: { rowId: 1 } }),
  },
  archive: { read: async () => Promise.resolve({ ok: true, value: '{}' }) },
  buildListingInput: () => ({ ok: false, error: { reason: 'not-ported', error: 'x' } }),
  salesWatch: o.sales ?? (() => undefined),
});

describe('market-watch store adapter', () => {
  it('listings reads the peer gone false list and an Err store.read stays an Err, ownIds reads the gone true list, and sourceRows reads runs through queueView and rows through checksByIds', () => {
    const asked: number[][] = [];
    const ports = marketWatchPorts(ctxOf({ asked }));
    const listed = ports.listings(LEAGUE);
    expect(listed.ok ? listed.value.map((l) => l.listingId) : []).toEqual([A]);
    const own = ports.ownIds(LEAGUE);
    expect(own.ok ? [...own.value] : []).toEqual([A, B]);

    const failing = marketWatchPorts(ctxOf({ failing: true }));
    expect(failing.listings(LEAGUE)).toEqual(readErr);
    expect(failing.ownIds(LEAGUE)).toEqual(readErr);

    const q = ports.queueView(LEAGUE);
    expect(q.ok).toBe(true);
    const rows = ports.sourceRows(view, A);
    // Newest first as the runs, whatever order the price store answered.
    expect(rows.ok ? rows.value.map((r) => r.id) : []).toEqual([9, 4]);
    expect(asked).toEqual([[9, 4]]);
    expect(ports.sourceRows(view, B)).toEqual({ ok: true, value: [] });
  });

  it('an absent salesWatch peer reads an empty soldMap, and a peer soldMap Err stays an Err', () => {
    const absent = marketWatchPorts(ctxOf({})).soldMap(LEAGUE);
    expect(absent.ok ? absent.value.size : -1).toBe(0);
    const failing = marketWatchPorts(ctxOf({ sales: () => ({ soldMap: () => readErr }) })).soldMap(
      LEAGUE,
    );
    expect(failing).toEqual(readErr);
  });
});
