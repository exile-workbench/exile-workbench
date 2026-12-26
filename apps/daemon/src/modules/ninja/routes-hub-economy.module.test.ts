// @layer module. S15c Task 4 (R5, R12 to R16; AC14 to AC21, AC43): GET /hub/data/economy/lines through createServer's guards and inject,
// over the real test store with every newest read and every prices read counted.
// S15c AC14, S15c AC15, S15c AC16, S15c AC17, S15c AC18, S15c AC19, S15c AC20 (R12 to R15).
import {
  ApiErrorSchema,
  EconomyAnswerSchema,
  LeagueIdSchema,
  NinjaPriceTableSchema,
  parseJson,
  type LeagueId,
} from '@exile-workbench/contracts';
import type { NinjaPassRow, NinjaStore } from '@exile-workbench/store';
import { createTestStore, type TestStore } from '@exile-workbench/store/testing';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { pino } from 'pino';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { z } from 'zod';
import { createServer } from '../../http/server.ts';
import { migrationFolders } from '../../migration-folders.ts';
import { registerEconomyRoute } from './routes-hub-economy.ts';

const PORT = 17863;
const TOKEN = 'e5'.repeat(32);
const AUTH = { host: `127.0.0.1:${String(PORT)}`, 'x-apt-token': TOKEN } as const;
const LEAGUE = LeagueIdSchema.parse('Rise of the Abyssal');
const OTHER = LeagueIdSchema.parse('Standard');
const T0 = 1_800_000_000_000;
const DAY_MS = 86_400_000;
const SHA = 'e36aedc27fe80e8dd151923d12b4422ad8a89b23d4938d9cf3e097f64f2c02e1';
const URL_LINES = '/hub/data/economy/lines';

const pricesAt = (divineChaos: number, orbDivines: number, uniques: object = {}): string =>
  JSON.stringify(
    NinjaPriceTableSchema.parse({
      v: 2,
      divineChaos,
      exaltedPerDivine: 400,
      exaltedChaos: divineChaos / 400,
      byTradeId: { chaos: 1, divine: divineChaos, exalted: divineChaos / 400 },
      lines: {
        'Chaos Orb': {
          type: 'Currency',
          divines: orbDivines,
          chaos: orbDivines * divineChaos,
          thin: false,
        },
      },
      readTypes: ['Currency'],
      currencySha256: SHA,
      uniques,
    }),
  );

const bodyOf = <T>(res: LightMyRequestResponse, schema: z.ZodType<T>): T => {
  const parsed = parseJson(res.body, schema, 'reply');
  if (!parsed.ok) {
    throw new Error(`reply ${String(res.statusCode)} does not parse: ${res.body}`);
  }
  return parsed.value;
};

type Counts = { newest: number[]; prices: number; yields: number };

type Rig = {
  readonly app: FastifyInstance;
  readonly counts: Counts;
  readonly seed: (league: LeagueId, ts: number, prices: string) => Promise<number>;
  readonly setLeague: (league: LeagueId | null) => void;
  readonly failNewest: () => void;
  readonly hold: () => void;
  readonly release: () => void;
  readonly get: (query?: string) => Promise<LightMyRequestResponse>;
};

describe('hub economy route', () => {
  const stores: TestStore[] = [];
  const apps: FastifyInstance[] = [];
  const rig = async (): Promise<Rig> => {
    const test = createTestStore({ folders: migrationFolders(), now: T0 });
    stores.push(test);
    const counts: Counts = { newest: [], prices: 0, yields: 0 };
    let league: LeagueId | null = LEAGUE;
    let failing = false;
    // Open by default: `hold` makes every parse wait until `release`.
    let gate: Promise<void> = Promise.resolve();
    let open = (): void => undefined;
    // Every prices read of a row the route gets is one parse: the route reads `prices` only to parse it.
    const countedRow = (row: NinjaPassRow): NinjaPassRow => ({
      ...row,
      get prices(): string {
        counts.prices += 1;
        return row.prices;
      },
    });
    const newest: NinjaStore['newest'] = (l, n) => {
      counts.newest.push(n);
      if (failing) {
        return { ok: false, error: { code: 'store.read', detail: 'disk gone at row 7' } };
      }
      const read = test.store.ninja.newest(l, n);
      return read.ok ? { ok: true, value: read.value.map(countedRow) } : read;
    };
    const app = createServer({ port: PORT, token: TOKEN, logger: pino({ level: 'silent' }) });
    apps.push(app);
    await registerEconomyRoute(app, {
      newest,
      league: () => league,
      yieldTurn: async () => {
        counts.yields += 1;
        return gate;
      },
      notBeforeMs: () => null,
      linesVary: (name) => name === 'Prism' || name === 'Chaos Orb',
    });
    const seed = async (l: LeagueId, ts: number, prices: string): Promise<number> => {
      const pending = test.store.ninja.insertPass({
        league: l,
        ts,
        first_download_ms: ts - 5_000,
        currency_sha256: SHA,
        divine_chaos: 100,
        exalted_per_divine: 400,
        types: '["Currency"]',
        missing: '[]',
        parts: '{}',
        prices_v: 2,
        prices,
        payload: '',
      });
      await test.mono.advanceAsync(0);
      const id = await pending;
      if (!id.ok) {
        throw new Error('seed insert refused');
      }
      return id.value.id;
    };
    return {
      app,
      counts,
      seed,
      setLeague: (l) => {
        league = l;
      },
      failNewest: () => {
        failing = true;
      },
      hold: () => {
        const held = Promise.withResolvers<undefined>();
        gate = held.promise;
        open = () => {
          held.resolve(undefined);
        };
      },
      release: () => {
        open();
      },
      get: async (query = '') =>
        app.inject({ method: 'GET', url: `${URL_LINES}${query}`, headers: AUTH }),
    };
  };
  afterEach(async () => {
    vi.restoreAllMocks();
    await Promise.all(apps.splice(0).map(async (app) => app.close()));
    await Promise.all(stores.splice(0).map(async (t) => t.store.close()));
  });

  it('a unique whose lines vary from copy to copy is marked, no other unique and nothing that is none is', async () => {
    const r = await rig();
    const jewel = {
      type: 'UniqueJewels',
      variant: 'Diamond',
      chaos: 100,
      listingCount: 7,
      thin: false,
    };
    const uniques = { Prism: [{ ...jewel, divines: 1 }], Plain: [{ ...jewel, divines: 1 }] };
    await r.seed(LEAGUE, T0, pricesAt(100, 9, uniques));
    const { rows } = bodyOf(await r.get('?sort=name&dir=asc'), EconomyAnswerSchema);
    expect(rows.map((row) => [row.name, Object.hasOwn(row, 'linesVary')])).toEqual([
      ['Chaos Orb', false],
      ['Plain', false],
      ['Prism', true],
    ]);
  });

  it('limit 0 answers 400 bad_request with zero store reads', async () => {
    const r = await rig();
    const res = await r.get('?limit=0');
    expect(res.statusCode).toBe(400);
    expect(bodyOf(res, ApiErrorSchema).code).toBe('bad_request');
    expect(r.counts.newest).toEqual([]);
  });

  it('a request without the token answers 401', async () => {
    const r = await rig();
    const res = await r.app.inject({ method: 'GET', url: URL_LINES, headers: { host: AUTH.host } });
    expect(res.statusCode).toBe(401);
    expect(r.counts.newest).toEqual([]);
  });

  it('no league answers no-league, no stored row no-pass and a newest prices of {} unreadable, each with no rows', async () => {
    const r = await rig();
    r.setLeague(null);
    expect(bodyOf(await r.get(), EconomyAnswerSchema)).toEqual({
      ok: true,
      league: null,
      state: 'no-league',
      pass: null,
      divineChaos: null,
      exaltedChaos: null,
      categories: [],
      matched: 0,
      rows: [],
    });
    r.setLeague(LEAGUE);
    expect(bodyOf(await r.get(), EconomyAnswerSchema)).toMatchObject({
      league: LEAGUE,
      state: 'no-pass',
      pass: null,
      matched: 0,
      rows: [],
    });
    await r.seed(LEAGUE, T0, '{}');
    expect(bodyOf(await r.get(), EconomyAnswerSchema)).toMatchObject({
      league: LEAGUE,
      state: 'unreadable',
      pass: null,
      divineChaos: null,
      categories: [],
      matched: 0,
      rows: [],
    });
  });

  it('three passes over 8 days answer ready with the newest pass id and first_download_ms, 2-point series and the newest rates', async () => {
    const r = await rig();
    await r.seed(LEAGUE, T0 - 8 * DAY_MS, pricesAt(100, 9));
    await r.seed(LEAGUE, T0 - DAY_MS, pricesAt(100, 2));
    const id = await r.seed(LEAGUE, T0, pricesAt(200, 3));
    const answer = bodyOf(await r.get(), EconomyAnswerSchema);
    expect(answer).toMatchObject({
      league: LEAGUE,
      state: 'ready',
      pass: { id, ts: T0, downloadedMs: T0 - 5_000 },
      divineChaos: 200,
      exaltedChaos: 0.5,
      categories: [{ category: 'Currency', lines: 1, thin: 0 }],
      matched: 1,
    });
    expect(answer.rows).toEqual([
      {
        category: 'Currency',
        name: 'Chaos Orb',
        variant: null,
        chaos: 600,
        last7Pct: 50,
        series: [0, 50],
        thin: false,
      },
    ]);
    expect(r.counts.newest).toEqual([1, 200]);
  });

  it('a failing newest read answers 500 internal_error with no detail', async () => {
    const r = await rig();
    r.failNewest();
    const res = await r.get();
    expect(res.statusCode).toBe(500);
    expect(bodyOf(res, ApiErrorSchema)).toEqual({
      code: 'internal_error',
      message: 'the daemon failed to answer',
    });
    expect(res.body).not.toContain('disk gone');
  });

  it('a second request with no new pass reads one row and a new pass makes one window read and one parse', async () => {
    const r = await rig();
    await r.seed(LEAGUE, T0 - DAY_MS, pricesAt(100, 2));
    await r.seed(LEAGUE, T0, pricesAt(100, 3));
    await r.get();
    expect(r.counts).toMatchObject({ newest: [1, 200], prices: 2 });
    await r.get('?sort=name&dir=asc');
    expect(r.counts).toMatchObject({ newest: [1, 200, 1], prices: 2 });
    await r.seed(LEAGUE, T0 + 3_600_000, pricesAt(100, 4));
    const answer = bodyOf(await r.get(), EconomyAnswerSchema);
    expect(r.counts).toMatchObject({ newest: [1, 200, 1, 1, 200], prices: 3 });
    expect(answer.rows[0]?.series).toEqual([0, 50, 100]);
  });

  it('a league change answers the new league and parses its whole window', async () => {
    const r = await rig();
    await r.seed(LEAGUE, T0, pricesAt(100, 3));
    await r.seed(OTHER, T0 - DAY_MS, pricesAt(100, 1));
    await r.seed(OTHER, T0, pricesAt(100, 2));
    await r.get();
    expect(r.counts.prices).toBe(1);
    r.setLeague(OTHER);
    const answer = bodyOf(await r.get(), EconomyAnswerSchema);
    expect(answer.league).toBe(OTHER);
    expect(answer.rows[0]?.series).toEqual([0, 100]);
    expect(r.counts.prices).toBe(3);
  });

  it('two requests during a 3-row build share it, yieldTurn runs between parses and each row parses once', async () => {
    const r = await rig();
    await r.seed(LEAGUE, T0 - 2 * DAY_MS, pricesAt(100, 1));
    await r.seed(LEAGUE, T0 - DAY_MS, pricesAt(100, 2));
    await r.seed(LEAGUE, T0, pricesAt(100, 3));
    r.hold();
    const first = r.get();
    await vi.waitFor(() => {
      expect(r.counts.yields).toBe(1);
    });
    // The second request reads its head while the first build waits on its first turn.
    const second = r.get('?sort=name');
    await vi.waitFor(() => {
      expect(r.counts.newest).toEqual([1, 200, 1]);
    });
    expect(r.counts).toMatchObject({ prices: 0, yields: 1 });
    r.release();
    const [a, b] = await Promise.all([first, second]);
    expect([a.statusCode, b.statusCode]).toEqual([200, 200]);
    expect(r.counts).toMatchObject({ newest: [1, 200, 1], prices: 3, yields: 3 });
    expect(bodyOf(b, EconomyAnswerSchema).rows[0]?.series).toEqual([0, 100, 200]);
  });

  it('no test sends a request outside the inject server', async () => {
    const sent = vi.spyOn(globalThis, 'fetch');
    const r = await rig();
    await r.seed(LEAGUE, T0, pricesAt(100, 3));
    expect((await r.get()).statusCode).toBe(200);
    expect(sent).not.toHaveBeenCalled();
  });
});
