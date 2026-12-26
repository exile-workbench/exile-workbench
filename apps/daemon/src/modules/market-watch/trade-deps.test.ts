// @layer module (a fake S3 client recording every call, and S3's real client over a counting transport and a test
// store). S12b R18, R27, AC5: every request at priority background, origin market-watch-poe2, a fetch naming its
// search record, the first 20 ids fetched as two requests of 10.
import { describe, expect, it } from 'vitest';
import { createTestStore } from '@exile-workbench/store/testing';
import {
  createTrade2Client,
  type TransportRequest,
  type TransportResponse,
} from '@exile-workbench/trade';
import { migrationFolders } from '../../migration-folders.ts';
import { drive } from './market-watch-fakes.ts';
import { readFixture } from '@exile-workbench/config/testing';
import {
  LeagueIdSchema,
  parseJson,
  PriceRunSchema,
  ListingIdSchema,
  QueryIdSchema,
  type ListingId,
} from '@exile-workbench/contracts';
import { sendReplay } from '@exile-workbench/pricing';
import type { Trade2Client } from '@exile-workbench/trade';
import { gateMsOf, MARKET_WATCH_ORIGIN, tradeDeps } from './trade-deps.ts';

const LEAGUE = LeagueIdSchema.parse('Rise of the Abyssal');
const QUERY = QueryIdSchema.parse('q-mw');
/** The ring run's stored body: a body S1's search-body schema accepts. */
const bodyOf = (): string => {
  const run = parseJson(
    readFixture('packages/contracts/fixtures/price/run-ring.json'),
    PriceRunSchema,
    'PriceRun',
  );
  if (!run.ok || run.value.queryBody === null) {
    throw new Error('run-ring.json holds no queryBody');
  }
  return run.value.queryBody;
};
const BODY = bodyOf();

const idsOf = (n: number): ListingId[] =>
  Array.from({ length: n }, (_, i) => ListingIdSchema.parse(`id${String(i).padStart(2, '0')}`));

type Seen = { readonly kind: string; readonly input: Readonly<Record<string, unknown>> };

const fakeClient = (resultIds: readonly ListingId[]) => {
  const seen: Seen[] = [];
  const client: Pick<Trade2Client, 'search' | 'fetch'> = {
    search: async (input) => {
      seen.push({ kind: 'search', input });
      return Promise.resolve({
        ok: true,
        value: {
          answer: { id: QUERY, result: [...resultIds], total: resultIds.length },
          body: input.body,
          archived: null,
          recordId: 'rec-search-1',
        },
        archived: null,
      });
    },
    fetch: async (input) => {
      seen.push({ kind: 'fetch', input });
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
  };
  return { client, seen };
};

describe('market-watch trade deps', () => {
  it('every search and fetch reaches the fake S3 client with priority background and origin market-watch-poe2, a fetch names its search record as parentId, and gateMs is at least 1000', async () => {
    const { client, seen } = fakeClient(idsOf(3));
    const deps = tradeDeps(client, LEAGUE);
    const signal = new AbortController().signal;
    await deps.search(BODY, signal);
    await deps.fetch(QUERY, idsOf(3), signal);
    expect(
      seen.map((s) => [s.kind, s.input['priority'], s.input['origin'], s.input['league']]),
    ).toEqual([
      ['search', 'background', MARKET_WATCH_ORIGIN, LEAGUE],
      ['fetch', 'background', MARKET_WATCH_ORIGIN, LEAGUE],
    ]);
    expect(seen[1]?.input['parentId']).toBe('rec-search-1');
    expect(seen[0]?.input['body']).toBe(BODY);

    expect(gateMsOf(() => null)('search')).toBe(1000);
  });

  it("a fetch of 20 ids through S3's real client over a counting transport sends exactly two fetch requests of 10 ids and one search, every acquire at background", async () => {
    const { test, sent, acquired } = realClientRig(25);
    const signal = new AbortController().signal;
    const page = await drive(
      test.mono,
      sendReplay(
        BODY,
        { game: 'poe2', nowMs: 0, rates: null, ownAccounts: [] },
        {
          ...tradeDeps(test.client, LEAGUE),
          delay: async () => Promise.resolve(),
          gateMs: gateMsOf(() => null),
          signal,
        },
      ),
    );
    expect(page.ok).toBe(true);
    const kinds = sent.map((req) => (req.path.includes('/search/') ? 'search' : 'fetch'));
    expect(kinds).toEqual(['search', 'fetch', 'fetch']);
    const chunks = sent
      .filter((req) => req.path.includes('/fetch/'))
      .map((req) => /fetch\/([^?]+)/u.exec(req.path)?.[1]?.split(',').length);
    expect(chunks).toEqual([10, 10]);
    expect(new Set(acquired)).toEqual(new Set(['background']));
    await drive(test.mono, test.store.close());
  });
});

const json = (status: number, body: unknown): TransportResponse => ({
  status,
  headers: { 'content-type': 'application/json' },
  body: new TextEncoder().encode(JSON.stringify(body)),
});

const entry = (id: string): Readonly<Record<string, unknown>> => ({
  id,
  listing: {
    indexed: '2026-10-31T06:00:00Z',
    account: { name: 'Seller#0001' },
    price: { type: '~price', amount: 1, currency: 'exalted' },
  },
  item: { name: `Item ${id}` },
});

/** S3's real client over a transport answering a search of `n` ids and each fetch page, counting both. */
const realClientRig = (n: number) => {
  const store = createTestStore({ folders: migrationFolders(), now: 1_793_016_000_000 });
  const sent: TransportRequest[] = [];
  const acquired: unknown[] = [];
  let sequence = 0;
  const client = createTrade2Client({
    acquire: async (req) => {
      acquired.push(req.priority);
      return Promise.resolve({ kind: 'granted' });
    },
    observe: () => undefined,
    transport: {
      identity: { id: 'own', account: null, exit: 'direct' },
      send: async (req) => {
        sent.push(req);
        if (req.path.includes('/search/')) {
          return Promise.resolve({
            ok: true,
            value: json(200, { id: QUERY, result: idsOf(n), total: n }),
          });
        }
        const ids = /fetch\/([^?]+)/u.exec(req.path)?.[1]?.split(',') ?? [];
        return Promise.resolve({ ok: true, value: json(200, { result: ids.map(entry) }) });
      },
    },
    session: async () => Promise.resolve({ ok: true, value: 'fixture-session-value-0123456789' }),
    appendRecord: async (record, signal) => store.store.archive.append(record, signal),
    archiveWritable: async (signal) => store.store.archive.writable(signal),
    clock: {
      mono: { now: () => store.mono.monoMs(), setTimer: () => () => undefined },
      wall: { now: () => store.wall.nowMs() },
    },
    rng: () => {
      sequence += 1;
      return `record-${String(sequence)}`;
    },
    userAgent: 'ExileWorkbench/0.0.0 (contact: user@example.com)',
    log: { warn: () => undefined },
  });
  return { test: { ...store, client }, sent, acquired };
};
