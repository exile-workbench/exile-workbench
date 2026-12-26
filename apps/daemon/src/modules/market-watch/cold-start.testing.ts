// Test support: a cold start's deps over a test store and a fake trade client, and the user's listing in its archive line.
import { runPricing } from '@exile-workbench/pricing';
import type { OwnListing, Store } from '@exile-workbench/store';
import type { Trade2Client } from '@exile-workbench/trade';
import type { ColdStartDeps } from './cold-start.ts';
import { ratesFor, recordedListings } from './market-watch-fakes.ts';
import { marketWatchPorts, type BuildListingInput } from './store-adapter.ts';
import { id, listing, NOW, queueLeague } from './tick-queue.testing.ts';
import { tradeDeps } from './trade-deps.ts';

export const ITEM = { name: 'Rune Loop', typeLine: 'Heavy Belt', ilvl: 80 } as const;

/** A trade2-fetch archive line whose result[1] is the user's listing. */
export const recordLine = (): string =>
  JSON.stringify({
    v: 1,
    kind: 'fetch',
    body: JSON.stringify({
      result: [
        { id: 'other0001', listing: {}, item: { typeLine: 'Ruby Ring' } },
        { id: id(1), listing: {}, item: ITEM },
      ],
    }),
  });

export const listingOf = (listingId = id(1), resultIndex = 1): OwnListing => {
  const { ask, ...own } = listing(1);
  return { ...own, listingId, ask: ask === null ? null : { ...ask, resultIndex } };
};

export type Seen = { readonly priority: string; readonly origin: string };

/** A fake trade client: every search answers no listing, each call's priority and origin recorded. */
const fakeClient = (seen: Seen[]): Pick<Trade2Client, 'search' | 'fetch'> => ({
  search: async (input) => {
    seen.push({ priority: input.priority, origin: input.origin });
    return Promise.resolve({
      ok: true,
      value: { answer: { result: [], total: 0 }, body: input.body, archived: null, recordId: null },
      archived: null,
    });
  },
  fetch: async (input) => {
    seen.push({ priority: input.priority, origin: input.origin });
    return Promise.resolve({
      ok: true,
      value: {
        listings: [],
        missing: [],
        unasked: [],
        complete: true,
        error: null,
        warnings: [],
        archived: [],
      },
      archived: null,
    });
  },
});

/** No poe.ninja pass, the rates of the recorded page. */
const noNinja = (): NonNullable<ColdStartDeps['ninja']> => {
  const rates = ratesFor(recordedListings());
  return {
    view: (league) => ({
      kind: 'missing',
      league,
      reason: 'no-pass',
      fill: 'idle',
      fillWaitMs: null,
      storeReason: null,
    }),
    rateTableOf: () => rates,
    priceExchange: () => ({
      ok: false,
      error: { reason: 'no-rates', missing: [], text: 'no exchange in this test' },
    }),
  };
};

export const depsOf = (
  store: Store,
  o: {
    readonly seen: Seen[];
    readonly build: BuildListingInput | null;
    readonly pricing?: typeof runPricing;
    readonly archiveFails?: boolean;
    readonly line?: string;
    readonly warned?: unknown[];
  },
): ColdStartDeps => {
  const ports = marketWatchPorts({
    shopWatch: { account: () => 'Owner#0001', listings: () => ({ ok: true, value: [] }) },
    marketWatch: store.marketWatch,
    pricing: store.pricing,
    archive: {
      read: async () =>
        Promise.resolve(
          o.archiveFails === true
            ? { ok: false, error: { code: 'archive.missing', detail: 'gone' } }
            : { ok: true, value: o.line ?? recordLine() },
        ),
    },
    buildListingInput: o.build,
    salesWatch: () => undefined,
  });
  return {
    ports,
    trade: {
      ...tradeDeps(fakeClient(o.seen), queueLeague()),
      delay: async () => Promise.resolve(),
      gateMs: () => 1000,
      signal: new AbortController().signal,
    },
    league: queueLeague(),
    tradeOptions: { collapse: 'app', currency: null, listed: null },
    ninja: noNinja(),
    tierTable: () => null,
    pseudoTables: () => null,
    ownAccounts: () => [],
    nowMs: () => NOW,
    runId: () => 'c'.repeat(32),
    underLowSinceMs: null,
    storeWritable: () => true,
    runPricing: o.pricing ?? runPricing,
    logger: { warn: (obj) => o.warned?.push(obj) },
  };
};
