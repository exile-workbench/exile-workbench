// @layer module. S17 Task 13 (R17, R20-R23; AC18, AC22, AC23): the EE2 reads through createServer's guards and inject,
// over the real ninja runtime on a scripted store, with every payload read and runNow counted.
import { readFixture } from '@exile-workbench/config/testing';
import {
  LeagueIdSchema,
  NinjaPriceTableSchema,
  parseJsonText,
  type NinjaPriceTable,
} from '@exile-workbench/contracts';
import {
  buildNinjaView,
  ee2Blob,
  ee2NamespaceMap,
  refusalOfMissingView,
  spliceNinjaPass,
} from '@exile-workbench/pricing';
import type { NinjaPassRow } from '@exile-workbench/store';
import type { FastifyInstance } from 'fastify';
import { pino } from 'pino';
import { afterEach, describe, expect, it } from 'vitest';
import { createServer } from '../../http/server.ts';
import { registerEe2Routes } from './ee2-routes.ts';
import { createNinjaRuntime } from './runtime.ts';

const PORT = 17862;
const TOKEN = 'c3'.repeat(32);
const AUTH = { host: `127.0.0.1:${String(PORT)}`, 'x-apt-token': TOKEN } as const;
const LEAGUE = LeagueIdSchema.parse('Forbidden Rites');
const WALL_MS = 1_800_000_000_000;
const MONO_MS = 50_000_000;
const SHA = 'e36aedc27fe80e8dd151923d12b4422ad8a89b23d4938d9cf3e097f64f2c02e1';
const OVERVIEW = `/ninja/ee2/overview?league=${encodeURIComponent(LEAGUE)}`;
const MAP = '/ninja/ee2/namespace-map';

const tableAt = (divineChaos: number): NinjaPriceTable =>
  NinjaPriceTableSchema.parse({
    v: 1,
    divineChaos,
    exaltedPerDivine: 500,
    exaltedChaos: divineChaos / 500,
    byTradeId: { chaos: 1, divine: divineChaos, exalted: divineChaos / 500 },
    lines: {},
    readTypes: ['Currency'],
    currencySha256: SHA,
  });

const payloadOfRow = (firstDownloadMs: number, chaosRate: string): string =>
  spliceNinjaPass({
    league: LEAGUE,
    firstDownloadMs,
    overviews: [
      {
        type: 'Currency',
        body: readFixture(
          'packages/pricing/src/ninja/fixtures/poe2-exchange-currency.json',
        ).replace('"chaos":10.67', `"chaos":${chaosRate}`),
      },
    ],
    missing: [],
  });

const rowOf = (id: number, payload: 'stored' | 'moved', divineChaos = 10): NinjaPassRow => {
  const firstDownloadMs = WALL_MS - 60_000 + id;
  return {
    id,
    league: LEAGUE,
    ts: firstDownloadMs,
    first_download_ms: firstDownloadMs,
    currency_sha256: SHA,
    divine_chaos: divineChaos,
    exalted_per_divine: 500,
    types: '["Currency"]',
    missing: '[]',
    parts: '{}',
    prices_v: 1,
    prices: JSON.stringify(tableAt(divineChaos)),
    payload: payload === 'stored' ? payloadOfRow(firstDownloadMs, String(id + 3.67)) : '',
  };
};

const blobOfRow = (row: NinjaPassRow): string => {
  const blob = ee2Blob({ payload: row.payload, table: tableAt(row.divine_chaos) });
  if (!blob.ok) {
    throw new Error('the test row has no blob');
  }
  return blob.value;
};

const jsonOf = (text: string): unknown => {
  const parsed = parseJsonText(text);
  if (!parsed.ok) {
    throw new Error(`not JSON: ${text.slice(0, 80)}`);
  }
  return parsed.value;
};

type Rig = {
  readonly app: FastifyInstance;
  readonly runtime: ReturnType<typeof createNinjaRuntime>;
  /** A row committed: the store answers its payload and the runtime's memo moves to it. */
  readonly store: (row: NinjaPassRow) => void;
  readonly payloadReads: () => number;
  readonly runNows: () => number;
  readonly logs: Readonly<Record<string, unknown>>[];
};

describe('ninja ee2 routes', () => {
  const apps: FastifyInstance[] = [];
  const rig = async (rows: readonly NinjaPassRow[]): Promise<Rig> => {
    const counts = { payload: 0, runNow: 0 };
    const logs: Readonly<Record<string, unknown>>[] = [];
    const known: NinjaPassRow[] = [...rows];
    const runtime = createNinjaRuntime({
      notBeforeMs: () => null,
      store: { newest: () => ({ ok: true, value: known.toReversed() }) },
      leagues: [LEAGUE],
      clock: { now: () => MONO_MS, setTimer: () => () => undefined },
      wallMs: () => WALL_MS,
      enabled: () => true,
      gameRunning: () => null,
      fillOf: () => ({ state: 'idle', waitMs: null }),
      runNow: async () => {
        counts.runNow += 1;
        return Promise.resolve('unchanged');
      },
    });
    const app = createServer({ port: PORT, token: TOKEN, logger: pino({ level: 'silent' }) });
    apps.push(app);
    await registerEe2Routes(app, {
      view: runtime.view,
      payloadOf: (id) => {
        counts.payload += 1;
        return { ok: true, value: known.find((r) => r.id === id)?.payload ?? null };
      },
      blobOf: runtime.blobOf,
      logger: { warn: (fields) => logs.push(fields) },
    });
    const store = (row: NinjaPassRow): void => {
      known.push(row);
      runtime.onStored(row);
    };
    return {
      app,
      runtime,
      store,
      payloadReads: () => counts.payload,
      runNows: () => counts.runNow,
      logs,
    };
  };
  afterEach(async () => {
    await Promise.all(apps.splice(0).map(async (app) => app.close()));
  });

  it("a newest row with payload '' serves a ready view and the overview answers 503 unreadable-payload and logs once", async () => {
    const r = await rig([rowOf(4, 'moved')]);
    expect(r.runtime.view(LEAGUE)).toMatchObject({ kind: 'ready', from: { overviewId: 4 } });

    for (let i = 0; i < 2; i += 1) {
      const res = await r.app.inject({ method: 'GET', url: OVERVIEW, headers: AUTH });
      expect(res.statusCode).toBe(503);
      expect(jsonOf(res.body)).toMatchObject({ ok: false, reason: 'unreadable-payload' });
    }
    expect(r.logs.filter((l) => l['event'] === 'ninja.ee2-unreadable')).toStrictEqual([
      { event: 'ninja.ee2-unreadable', league: LEAGUE, rowId: 4, why: 'no-payload' },
    ]);
    expect(r.payloadReads()).toBe(1);
  });

  it("a stored servable pass answers 200 with the blob, a second ask reads no payload, a new row answers its blob, no-pass answers 503 with S8 R19's text and one runNow, held 503 held, league a/b 400", async () => {
    const first = rowOf(7, 'stored');
    const r = await rig([first]);
    const one = await r.app.inject({ method: 'GET', url: OVERVIEW, headers: AUTH });
    expect([one.statusCode, one.headers['content-type'], one.body]).toStrictEqual([
      200,
      'application/json; charset=utf-8',
      blobOfRow(first),
    ]);
    const again = await r.app.inject({ method: 'GET', url: OVERVIEW, headers: AUTH });
    expect(again.body).toBe(one.body);
    expect(r.payloadReads()).toBe(1);

    const next = rowOf(8, 'stored', 12);
    r.store(next);
    const fresh = await r.app.inject({ method: 'GET', url: OVERVIEW, headers: AUTH });
    expect(fresh.body).toBe(blobOfRow(next));
    expect(fresh.body).not.toBe(one.body);
    expect(r.payloadReads()).toBe(2);
    expect(r.runNows()).toBe(0);

    const empty = await rig([]);
    const none = await empty.app.inject({ method: 'GET', url: OVERVIEW, headers: AUTH });
    const missing = buildNinjaView({
      league: LEAGUE,
      newestRow: null,
      heldCurrency: null,
      enabled: true,
      storeReason: null,
      fill: { state: 'idle', waitMs: null },
      wallMs: WALL_MS,
    });
    const refusal = missing.kind === 'missing' ? refusalOfMissingView(missing) : null;
    expect(none.statusCode).toBe(503);
    expect(jsonOf(none.body)).toStrictEqual({
      ok: false,
      reason: 'no-pass',
      error: refusal !== null && 'text' in refusal ? refusal.text : null,
    });
    expect(empty.runNows()).toBe(1);
    expect(empty.payloadReads()).toBe(0);

    empty.runtime.onHeld({ league: LEAGUE, downloadedMs: WALL_MS - 1_000, table: tableAt(10) });
    const held = await empty.app.inject({ method: 'GET', url: OVERVIEW, headers: AUTH });
    expect(held.statusCode).toBe(503);
    expect(jsonOf(held.body)).toMatchObject({ ok: false, reason: 'held' });

    const bad = await r.app.inject({
      method: 'GET',
      url: '/ninja/ee2/overview?league=a%2Fb',
      headers: AUTH,
    });
    expect(bad.statusCode).toBe(400);
    expect(jsonOf(bad.body)).toMatchObject({ code: 'bad_request' });
  });

  it('without the token 401, POST refused, the namespace map equals ee2NamespaceMap, and the fake transports see no request', async () => {
    const r = await rig([rowOf(7, 'stored')]);
    for (const url of [MAP, OVERVIEW]) {
      const anon = await r.app.inject({ method: 'GET', url, headers: { host: AUTH.host } });
      expect(anon.statusCode).toBe(401);
      const post = await r.app.inject({ method: 'POST', url, headers: AUTH, payload: {} });
      expect([404, 405]).toContain(post.statusCode);
    }
    const map = await r.app.inject({ method: 'GET', url: MAP, headers: AUTH });
    expect([map.statusCode, map.headers['content-type'], map.body]).toStrictEqual([
      200,
      'application/json; charset=utf-8',
      ee2NamespaceMap(),
    ]);
    // The routes hold no transport: the only way to a download is runNow, and a served pass never calls it.
    expect([r.runNows(), r.payloadReads()]).toStrictEqual([0, 0]);
  });
});
