// @layer module. The bank routes (R21) over a real bank on a hand clock: AC35 burns, AC36 incidents, AC37 refusals, AC38 grants.
import { parseBankRouteRefusal } from '@exile-workbench/contracts';
import { createBank } from '@exile-workbench/trade';
import type { BankLog, BankPersistence, CoreBank, TransportIdentity } from '@exile-workbench/trade';
import type { FastifyInstance } from 'fastify';
import { pino } from 'pino';
import { describe, expect, it } from 'vitest';
import { createServer } from '../../http/server.ts';
import { registerBankRoutes } from './routes.ts';

const PORT = 17862;
const TOKEN = 'b2'.repeat(32);
const OWN: TransportIdentity = { id: 'own', account: 'acc', exit: 'direct' } as const;
const WALL = 1_800_000_000_000;

type Rig = {
  readonly app: FastifyInstance;
  readonly bank: CoreBank;
  readonly lines: readonly Readonly<Record<string, unknown>>[];
};

// Monotonic time stands at 0: nothing in these cases waits on a timer.
const persistence = (): BankPersistence => ({
  load: async () => {
    await Promise.resolve();
  },
  unread: () => false,
  settle: async () => {
    await Promise.resolve();
    return 0;
  },
  saveOn: async () => {
    await Promise.resolve();
  },
  health: () => ({ consecutiveFailures: 0, lastStoredMs: null }),
  stop: () => undefined,
});

const rig = async (): Promise<Rig> => {
  const lines: Readonly<Record<string, unknown>>[] = [];
  const log: BankLog = {
    info: (fields) => {
      lines.push(fields);
    },
    warn: (fields) => {
      lines.push(fields);
    },
  };
  const bank = await createBank({
    identities: [OWN],
    mono: { now: () => 0, setTimer: () => () => undefined },
    wall: { now: () => WALL },
    log,
    persistence: persistence(),
    backgroundEnabled: () => true,
  });
  const app = createServer({ port: PORT, token: TOKEN, logger: pino({ level: 'silent' }) });
  await registerBankRoutes(app, { bank, identity: OWN });
  return { app, bank, lines };
};

const headers = (token: string | null): Readonly<Record<string, string>> => ({
  host: `127.0.0.1:${String(PORT)}`,
  'content-type': 'application/json',
  ...(token === null ? {} : { 'x-apt-token': token }),
});

type Answer = { readonly status: number; readonly json: unknown };

const send = async (
  app: FastifyInstance,
  url: string,
  opts: { readonly body: unknown; readonly token: string | null },
): Promise<Answer> => {
  const res = await app.inject({
    method: 'POST',
    url,
    headers: headers(opts.token),
    payload: typeof opts.body === 'string' ? opts.body : JSON.stringify(opts.body),
  });
  return { status: res.statusCode, json: res.json() };
};

const post = async (app: FastifyInstance, url: string, body: unknown): Promise<Answer> =>
  send(app, url, { body, token: TOKEN });

// A search tier of 3 per 5 s that reports `used` slots taken.
const searchTier = (used: number): Readonly<Record<string, string>> => ({
  'X-Rate-Limit-Rules': 'Account',
  'X-Rate-Limit-Account': '3:5:60',
  'X-Rate-Limit-Account-State': `${String(used)}:5:0`,
});

describe('bank routes', () => {
  it('/bank/observe with 2 more used than granted answers burned 2 and the next admission sees the burn, and a body that says nothing about pacing answers observed false', async () => {
    const r = await rig();

    const silent = await post(r.app, '/bank/observe', {
      family: 'search',
      status: 200,
      headers: {},
    });
    const burn = await post(r.app, '/bank/observe', {
      family: 'search',
      origin: 'browser',
      status: 200,
      headers: searchTier(2),
    });
    const next = await post(r.app, '/bank/grant', { family: 'search', priority: 'background' });

    expect(silent).toEqual({ status: 200, json: { ok: true, observed: false, burned: 0 } });
    expect(burn).toEqual({ status: 200, json: { ok: true, observed: true, burned: 2 } });
    expect(r.bank.status().families.search?.windows[0]?.used).toBe(2);
    expect(next).toEqual({ status: 200, json: { granted: false, waitMs: 5500 } });
  });

  it('/bank/observe with no status member reaches the bank as status null: it learns nothing and burns nothing (R20)', async () => {
    const r = await rig();
    const before = JSON.stringify(r.bank.status());

    const res = await post(r.app, '/bank/observe', { family: 'search', headers: searchTier(2) });

    expect(res).toEqual({ status: 200, json: { ok: true, observed: false, burned: 0 } });
    expect(JSON.stringify(r.bank.status())).toBe(before);
  });

  it('/bank/observe reporting a 429 with origin browser records a 429 incident with origin browser', async () => {
    const r = await rig();

    const res = await post(r.app, '/bank/observe', {
      family: 'search',
      origin: 'browser',
      status: 429,
      headers: { ...searchTier(3), 'Retry-After': '30' },
    });

    expect(res.status).toBe(200);
    expect(r.bank.status().incidents).toEqual([
      expect.objectContaining({ kind: '429', family: 'search', origin: 'browser' }),
    ]);
  });

  it('no token, a 70000-byte body, an unknown family, headers null and priority Agent2 answer 401, 400, 400, 400, 400 without touching state and priority Background is background', async () => {
    const r = await rig();
    const before = JSON.stringify(r.bank.status());
    const big = JSON.stringify({ family: 'search', origin: 'x'.repeat(70000) });

    for (const url of ['/bank/observe', '/bank/grant']) {
      const noToken = await send(r.app, url, {
        body: { family: 'search', headers: {} },
        token: null,
      });
      expect(noToken.status).toBe(401);
      const tooBig = await post(r.app, url, big);
      expect(tooBig.status).toBe(400);
      expect(tooBig.json).toEqual({ ok: false, error: 'body too large' });
      expect(parseBankRouteRefusal(tooBig.json).ok).toBe(true);
      expect(await post(r.app, url, { family: 'stash', headers: {} })).toEqual({
        status: 400,
        json: { ok: false, error: 'unknown family' },
      });
    }
    expect(await post(r.app, '/bank/observe', { family: 'search', headers: null })).toEqual({
      status: 400,
      json: { ok: false, error: 'headers must be an object' },
    });
    expect(await post(r.app, '/bank/grant', { family: 'search', priority: 'Agent2' })).toEqual({
      status: 400,
      json: { ok: false, error: 'unknown priority' },
    });
    expect(JSON.stringify(r.bank.status())).toBe(before);
    expect(r.lines).toEqual([]);

    const granted = await post(r.app, '/bank/grant', { family: 'fetch', priority: 'Background' });
    expect(granted).toEqual({ status: 200, json: { granted: true } });
    expect(r.lines).toEqual([expect.objectContaining({ event: 'grant', priority: 'background' })]);
  });

  it('S48 R23: a plugin family no plugin declared answers 400 unknown family on both routes, spends nothing', async () => {
    const r = await rig();
    const family = 'plugin.sample-plugin.search';

    const grant = await post(r.app, '/bank/grant', { family, priority: 'background' });
    const observe = await post(r.app, '/bank/observe', {
      family,
      status: 200,
      headers: searchTier(1),
    });

    expect(grant).toEqual({ status: 400, json: { ok: false, error: 'unknown family' } });
    expect(observe).toEqual({ status: 400, json: { ok: false, error: 'unknown family' } });
    expect(Object.keys(r.bank.status().families)).not.toContain(family);
  });
  it('review S2: /bank/grant with an origin the reserve keeps answers 400 reserved origin and spends nothing, another origin is granted', async () => {
    const r = await rig();
    r.bank.keepBackgroundSearch('own', ['shop-watch-poe2', 'shop-watch-poe1']);
    const before = JSON.stringify(r.bank.status());

    for (const origin of ['shop-watch-poe2', 'shop-watch-poe1']) {
      expect(
        await post(r.app, '/bank/grant', { family: 'search', origin, priority: 'background' }),
      ).toEqual({ status: 400, json: { ok: false, error: 'reserved origin' } });
    }
    expect(JSON.stringify(r.bank.status())).toBe(before);

    const market = await post(r.app, '/bank/grant', {
      family: 'search',
      origin: 'market-watch-poe2',
      priority: 'background',
    });
    expect(market).toEqual({ status: 200, json: { granted: true } });
  });

  it('a refused /bank/grant answers granted false with the wait, a grant omits waitMs', async () => {
    const r = await rig();
    const grant = await post(r.app, '/bank/grant', { family: 'search', origin: 'tab' });
    const refused = await post(r.app, '/bank/grant', {
      family: 'search',
      origin: 'tab',
      priority: 'background',
    });

    expect(grant).toEqual({ status: 200, json: { granted: true } });
    expect(refused).toEqual({ status: 200, json: { granted: false, waitMs: 5500 } });
  });
});
