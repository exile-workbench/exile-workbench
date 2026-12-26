// The rows the Hub's PoE1 render paints (S31 AC1): each game's sales, own listings and poe.ninja pass, and PoE1's stash, all synthetic, written by the stores' own ops. Test code only.
import { createHash } from 'node:crypto';
import { readFixture } from '@exile-workbench/config/testing';
import {
  ListingIdSchema,
  NinjaPoe1DenseSchema,
  NinjaPriceTableSchema,
  parseJson,
  type Game,
  type ListingId,
} from '@exile-workbench/contracts';
import type { LedgerRow } from '@exile-workbench/store';
import { createClock } from '../src/adapters/clock.ts';
import { poe1PassRow } from '../src/modules/ninja-poe1/index.ts';
import { createStoreLog, openDaemonStore, openPoe1Store } from '../src/start/store.ts';

import { belt, boots, DIVINE, HOUR, jewel, leagueOf, must, type Target } from './hub-seed-kit.ts';
import { seedStash } from './hub-stash-seed.ts';

export const OWN_ACCOUNT = 'Seller1#0001';

const listingId = (n: number): ListingId => ListingIdSchema.parse(n.toString(16).padStart(64, '0'));

type Sold = {
  readonly amount: number;
  readonly currency: string;
  readonly chaos: number | null;
  readonly item: object;
};
type Rows = { readonly sold: readonly Sold[]; readonly asks: readonly Ask[] };
type Ask = {
  readonly item: object;
  readonly price: { readonly type: string; readonly amount: number; readonly currency: string };
};
const amulet = {
  name: 'Astramentis',
  typeLine: 'Stellar Amulet',
  baseType: 'Stellar Amulet',
  frameType: 3,
} as const;
const ring = {
  name: 'Gale Band',
  typeLine: 'Sapphire Ring',
  baseType: 'Sapphire Ring',
  frameType: 2,
} as const;

// Enough rows for every list to scroll.
const FILL = 18;
const fillItem = (n: number): object => ({
  ...boots,
  name: `Listed ${String(n + 1)}`,
});
const fillSold = (): readonly Sold[] =>
  Array.from({ length: FILL }, (_, n) => ({
    amount: n + 1,
    currency: 'chaos',
    chaos: n + 1,
    item: fillItem(n),
  }));
const fillAsks = (): readonly Ask[] =>
  Array.from({ length: FILL }, (_, n) => ({
    item: fillItem(n),
    price: { type: '~price', amount: n + 5, currency: 'chaos' },
  }));

const rowsOf = (game: Game): Rows =>
  game === 'poe1'
    ? {
        sold: [
          { amount: 25, currency: 'divine', chaos: 25 * DIVINE, item: belt },
          { amount: 40, currency: 'chaos', chaos: 40, item: boots },
          { amount: 1, currency: 'mirror', chaos: null, item: jewel },
          ...fillSold(),
        ],
        asks: [
          { item: belt, price: { type: '~b/o', amount: 27, currency: 'divine' } },
          { item: boots, price: { type: '~price', amount: 60, currency: 'chaos' } },
          { item: jewel, price: { type: '~b/o', amount: 3, currency: 'divine' } },
          ...fillAsks(),
        ],
      }
    : {
        sold: [
          { amount: 12, currency: 'divine', chaos: 12 * DIVINE, item: amulet },
          { amount: 80, currency: 'exalted', chaos: 70, item: ring },
          ...fillSold(),
        ],
        asks: [
          { item: amulet, price: { type: '~b/o', amount: 14, currency: 'divine' } },
          { item: ring, price: { type: '~price', amount: 90, currency: 'exalted' } },
          ...fillAsks(),
        ],
      };

const seedSales = async ({ game, store, nowMs }: Target): Promise<void> => {
  const rows = rowsOf(game).sold.map(({ amount, currency, chaos, item }, n): LedgerRow => ({
    listingId: listingId(n + 1),
    soldAt: nowMs - (n * 20 + 2) * HOUR,
    priceAmount: amount,
    priceCurrency: currency,
    chaosValue: chaos,
    rateDivine: DIVINE,
    rateExalted: game === 'poe1' ? null : 0.9,
    item: JSON.stringify(item),
    archive: { file: 'history/seed.jsonl', offset: n, length: 1 },
    resultIndex: n,
  }));
  must(
    'sales',
    await store.salesWatch.record({
      league: leagueOf(game),
      firstSeen: nowMs,
      rows,
      ownIds: new Set(),
      stampedAt: nowMs,
    }),
  );
};

const ownIds = (game: Game): readonly ListingId[] =>
  rowsOf(game).asks.map((_ask, n) => listingId(n + 100));

// The shop walk's fetch line: the ask rows are derived from it, the poll names the listings.
const seedAsks = async ({ game, store, nowMs }: Target): Promise<void> => {
  const ids = ownIds(game);
  const body = JSON.stringify({
    result: rowsOf(game).asks.map(({ item, price }, n) => ({
      id: ids[n],
      listing: {
        indexed: new Date(nowMs - 30 * HOUR).toISOString(),
        account: { name: OWN_ACCOUNT },
        price,
      },
      item,
    })),
  });
  must(
    'asks',
    await store.archive.append(
      {
        v: 1,
        id: 'seed-fetch',
        ts: nowMs - HOUR,
        durationMs: 1,
        game,
        kind: 'fetch',
        identity: 'own',
        priority: 'background',
        origin: `shop-watch-${game}`,
        league: leagueOf(game),
        queryId: null,
        parentId: null,
        chunk: null,
        method: 'GET',
        url: 'https://example.invalid/api/trade/fetch',
        requestHeaders: { accept: 'application/json', 'user-agent': 'seed' },
        requestBody: null,
        status: 200,
        responseHeaders: {},
        body,
        bodyBase64: null,
        bodyBytes: body.length,
        outcome: 'ok',
      },
      new AbortController().signal,
    ),
  );
};

const seedPoll = async ({ game, store, nowMs }: Target): Promise<void> => {
  const ids = ownIds(game);
  must(
    'poll',
    await store.shopWatch.recordPoll({
      poll: {
        ts: nowMs - HOUR,
        league: leagueOf(game),
        account: OWN_ACCOUNT,
        total: ids.length,
        searched: ids.length,
        resolved: ids.length,
        seen: ids.length,
        searches: 1,
        fetches: 1,
        stopped: null,
        baseline: true,
        delisted: false,
        refusal: null,
        collapseTotal: null,
        collapsePolls: null,
        stamped: 0,
        added: ids.length,
        stockHash: 'seed',
        evidence: '',
      },
      seenIds: ids,
      stamps: [],
    }),
  );
};

const essences = () => ({
  type: 'Essence',
  lines: Array.from({ length: 12 }, (_, n) => ({
    name: `Essence ${String(n + 1)}`,
    chaos: n / 2 + 1,
  })),
});
/** Blocks the pricer does not read: the Economy lists them too (R9, D24). */
const MORE = [
  {
    type: 'Scarab',
    lines: [{ name: 'Gilded Divination Scarab', chaos: 7, graph: [1, 2, 4, 3, 6, 8, 9] }],
  },
  { type: 'UniqueRelic', lines: [{ name: 'The Original Scripture', chaos: 2100 }] },
  {
    type: 'Fragment',
    lines: [{ name: 'Mortal Hope', chaos: 18.5, graph: [0, -1, -3, -2, -4, -6, -5] }],
  },
] as const;

const seedPass = async ({ game, store, nowMs }: Target): Promise<void> => {
  // poe.ninja's compact wire form: the fixture is stored pretty-printed (D-S23X-4).
  const pretty = readFixture('packages/contracts/fixtures/ninja-poe1/dense-overview.json');
  const dense = must('the pass fixture', parseJson(pretty, NinjaPoe1DenseSchema, 'NinjaPoe1Dense'));
  const body = JSON.stringify({
    ...dense,
    itemOverviews: [...dense.itemOverviews, ...MORE, essences()],
  });
  must(
    'pass',
    await store.ninja.insertPass(
      poe1PassRow({
        league: leagueOf(game),
        body,
        bodySha256: createHash('sha256').update(body).digest('hex'),
        wallMs: nowMs,
      }),
    ),
  );
};

/** PoE2's priced pass as the ninja job stores one. */
const seedPoe2Pass = async ({ game, store, nowMs }: Target): Promise<void> => {
  const prices = NinjaPriceTableSchema.parse({
    v: 2,
    divineChaos: DIVINE,
    exaltedPerDivine: 400,
    exaltedChaos: DIVINE / 400,
    byTradeId: { chaos: 1, divine: DIVINE, exalted: DIVINE / 400 },
    lines: {
      'Fracturing Orb': { type: 'Currency', divines: 2, chaos: 2 * DIVINE, thin: false },
      'Perfect Jeweller Orb': { type: 'Currency', divines: 0.4, chaos: 0.4 * DIVINE, thin: false },
      ...Object.fromEntries(
        Array.from({ length: 24 }, (_, n) => [
          `Essence ${String(n + 1)}`,
          { type: 'Currency', divines: 0.01, chaos: 0.01 * DIVINE, thin: false },
        ]),
      ),
      'Soul Core of Cholotl': { type: 'SoulCores', divines: 1, chaos: DIVINE, thin: true },
    },
    readTypes: ['Currency', 'SoulCores'],
    currencySha256: 'e'.repeat(64),
    uniques: {},
  });
  must(
    'the PoE2 pass',
    await store.ninja.insertPass({
      league: leagueOf(game),
      ts: nowMs,
      first_download_ms: nowMs - 5000,
      currency_sha256: 'e'.repeat(64),
      divine_chaos: DIVINE,
      exalted_per_divine: 400,
      types: '["Currency","SoulCores"]',
      missing: '[]',
      parts: '{}',
      prices_v: 2,
      prices: JSON.stringify(prices),
      payload: '',
    }),
  );
};

const seedAll = async (
  target: Target,
  seeds: readonly ((target: Target) => Promise<void>)[],
): Promise<void> => {
  for (const seed of seeds) {
    await seed(target);
  }
};

/** Writes both games' rows into the folder's two state files, as their stores would, and closes the files. */
export const seedHub = async (dataDir: string): Promise<void> => {
  const clock = createClock();
  const nowMs = clock.nowMs();
  const opts = { dataDir, clock, modules: [], log: createStoreLog() };
  const poe2 = must('the PoE2 store', await openDaemonStore(opts));
  try {
    const poe1 = must('the PoE1 store', await openPoe1Store(poe2, opts));
    try {
      await seedAll({ game: 'poe2', store: poe2, nowMs }, [
        seedSales,
        seedAsks,
        seedPoll,
        seedPoe2Pass,
      ]);
      await seedAll({ game: 'poe1', store: poe1, nowMs }, [
        seedSales,
        seedAsks,
        seedPoll,
        seedStash,
        seedPass,
      ]);
    } finally {
      await poe1.close();
    }
  } finally {
    await poe2.close();
  }
};
