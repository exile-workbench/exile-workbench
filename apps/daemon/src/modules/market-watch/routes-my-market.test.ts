// @layer module (createServer's guards and inject over fake ports). S12b R21, R22, AC24: GET /my-market.
import { describe, expect, it } from 'vitest';
import { pino } from 'pino';
import {
  ApiErrorSchema,
  LeagueIdSchema,
  ListingIdSchema,
  MyMarketAnswerSchema,
} from '@exile-workbench/contracts';
import type { OwnListing, QueueView } from '@exile-workbench/store';
import { createServer } from '../../http/server.ts';
import { registerMyMarketRoute, type MyMarketRouteDeps } from './routes-my-market.ts';

const PORT = 17862;
const TOKEN = 'c3'.repeat(32);
const AUTH = { host: `127.0.0.1:${String(PORT)}`, 'x-apt-token': TOKEN } as const;
const NOW = 1_793_016_000_000;
const LEAGUE = LeagueIdSchema.parse('Forbidden Rites');

const listing = (): OwnListing => ({
  league: LEAGUE,
  listingId: ListingIdSchema.parse('mine0001'),
  account: 'Owner#0001',
  firstSeenMs: NOW - 3_600_000,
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

const emptyView = (): QueueView => ({
  lastAskedAt: () => 0,
  newestRun: () => null,
  runs: () => [],
  deferral: () => null,
});

type StoreState = 'readable' | 'failing';

const depsOf = (state: StoreState): MyMarketRouteDeps => ({
  ports: {
    listings: () =>
      state === 'failing'
        ? { ok: false, error: { code: 'store.read', detail: 'disk gone' } }
        : { ok: true, value: [listing()] },
    queueView: () => ({ ok: true, value: emptyView() }),
    checksByIds: () => ({ ok: true, value: [] }),
    soldMap: () => ({ ok: true, value: new Map() }),
  },
  settings: () => ({ cutPercent: 10, cutHours: 12 }),
  nowMs: () => NOW,
  log: { warn: () => undefined },
});

const appOf = async (state: StoreState) => {
  const app = createServer({ port: PORT, token: TOKEN, logger: pino({ level: 'silent' }) });
  await registerMyMarketRoute(app, depsOf(state));
  await app.ready();
  return app;
};

describe('my market route', () => {
  it("no token answers 401, league .. answers 400 bad_request, a failing store read 500 with the daemon's ApiError, and a run-less listing reads priced never", async () => {
    const app = await appOf('readable');
    const url = `/my-market?league=${encodeURIComponent(LEAGUE)}`;
    const noToken = await app.inject({ method: 'GET', url, headers: { host: AUTH.host } });
    expect(noToken.statusCode).toBe(401);
    const bad = await app.inject({ method: 'GET', url: '/my-market?league=..', headers: AUTH });
    expect(bad.statusCode).toBe(400);
    expect(ApiErrorSchema.parse(bad.json()).code).toBe('bad_request');
    const ok = await app.inject({ method: 'GET', url, headers: AUTH });
    expect(ok.statusCode).toBe(200);
    const answer = MyMarketAnswerSchema.parse(ok.json());
    expect(answer.rows.map((r) => [r.priced, r.verdict.action, r.band])).toEqual([
      ['never', 'silent', null],
    ]);
    await app.close();

    const failing = await appOf('failing');
    const down = await failing.inject({ method: 'GET', url, headers: AUTH });
    // The daemon's ApiError has no 503 code: a failed store read is its 500 (as GET /jobs/:name/runs).
    expect(down.statusCode).toBe(500);
    expect(ApiErrorSchema.parse(down.json()).code).toBe('internal_error');
    await failing.close();
  });
});
