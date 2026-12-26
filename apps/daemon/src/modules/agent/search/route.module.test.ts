// @layer module. S34 R3, R4, R5, R8, AC3, AC4, AC5, AC8 (search): the route over the daemon's real server, a real trade
// client on a fake transport and a fake bank (the bank spy), an in-memory agent_searches port. No request leaves.
import { readFixture } from '@exile-workbench/config/testing';
import {
  AgentRatesAnswerSchema,
  LeagueIdSchema,
  parseJsonText,
  type Game,
} from '@exile-workbench/contracts';
import { pino } from 'pino';
import type { BaseContext, Peers } from '../../../define-module.ts';
import type { AgentSearchesStore, AgentSearchRow } from '@exile-workbench/store';
import { always, gameHarness, type GameHarness } from '@exile-workbench/trade/testing';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { TradeClientOf } from '@exile-workbench/trade';
import { testModuleContext } from '../../../module-context.testing.ts';
import { serveAgent, type Served } from '../agent.testing.ts';

const URL = '/v1/agent/trade/search';
const POE2_LEAGUE = 'Forbidden Rites';

const Fixture = z.object({
  request: z.record(z.string(), z.unknown()),
  poe2Upstream: z.object({ search: z.unknown(), fetch: z.unknown() }),
});
const fixture = (): z.infer<typeof Fixture> => {
  const text = parseJsonText(
    readFixture('packages/contracts/fixtures/agent/agent-trade-search.json'),
  );
  return Fixture.parse(text.ok ? text.value : null);
};

const json = (value: unknown) => ({
  status: 200,
  headers: { 'content-type': 'application/json' },
  body: new TextEncoder().encode(JSON.stringify(value)),
});

/** Both games' clients over one fake GGG answering the fixture's PoE2 search and fetch by path, each with its bank spy. */
type Ggg = { readonly [K in Game]: GameHarness<K> };

const fakeGgg = (): Ggg => {
  const { poe2Upstream } = fixture();
  const search = always(json(poe2Upstream.search));
  const fetch = always(json(poe2Upstream.fetch));
  const script: Parameters<typeof gameHarness>[1] = async (req, signal) =>
    req.path.includes('/fetch/') ? fetch(req, signal) : search(req, signal);
  return { poe1: gameHarness('poe1', script), poe2: gameHarness('poe2', script) };
};

const leagues = (poe2League: string | null) => (game: Game) => {
  if (game === 'poe1') {
    return LeagueIdSchema.parse('Mercenaries');
  }
  return poe2League === null ? null : LeagueIdSchema.parse(poe2League);
};

const memoryRows = (): AgentSearchesStore => {
  const rows: AgentSearchRow[] = [];
  return {
    insert: async (row) => {
      rows.push({ ...row, id: rows.length + 1 });
      return Promise.resolve({ ok: true, value: rows.length });
    },
    newestAnchor: () => ({ ok: true, value: null }),
    newestNear: () => ({ ok: true, value: [] }),
    rowsOf: () => ({ ok: true, value: [] }),
  };
};

/** The daemon with the clients of ggg, both games' stores (writable or not) and the PoE2 league as given. */
const serve = async (
  ggg: Ggg,
  opts: { readonly poe2League: string | null; readonly writable: boolean },
  extra: Extra = {},
): Promise<Served> => {
  const context = testModuleContext('agent');
  const base = context.store;
  const rows = memoryRows();
  const tradeFor = <G extends Game>(game: G): TradeClientOf<G> => ggg[game].client;
  return serveAgent({
    trade: { tradeFor },
    ...(extra.ninja === undefined ? {} : { ninja: { ninja: extra.ninja } }),
    context: {
      leagueOf: leagues(opts.poe2League),
      storeFor: () => ({
        ok: true,
        value: {
          ...base,
          agent: { searches: rows, characters: { insert: unusedInsert, freshOf: unusedRead } },
          archive: {
            ...base.archive,
            writable: async () => Promise.resolve(opts.writable),
            ...(extra.appendLine === undefined ? {} : { appendLine: extra.appendLine }),
          },
        },
      }),
      ...(extra.logger === undefined ? {} : { logger: extra.logger }),
      ...(extra.secret === undefined
        ? {}
        : {
            trade: {
              ...context.trade,
              session: {
                save: unusedInsert,
                source: async () =>
                  Promise.resolve({ ok: true as const, value: extra.secret ?? '' }),
              },
            },
          }),
    },
  });
};

/** The archive's line append, the logger and the session cookie of one run. */
type Extra = {
  readonly appendLine?: NonNullable<BaseContext['store']['archive']['appendLine']>;
  readonly logger?: BaseContext['logger'];
  readonly secret?: string;
  readonly ninja?: NonNullable<Peers['ninja']> | undefined;
};

const unusedInsert = async (): Promise<never> => Promise.reject(new Error('unused'));
const unusedRead = (): never => {
  throw new Error('unused');
};

const post = async (served: Served, body: unknown) =>
  served.call({
    method: 'POST',
    url: URL,
    headers: { 'content-type': 'application/json' },
    payload: JSON.stringify(body),
  });

describe('search body', () => {
  it('offset 100 and top 11 answer the fixture range texts, league an unknown field', async () => {
    const served = await serveAgent();
    const body = fixture().request;
    const offset = await post(served, { ...body, offset: 100 });
    expect([offset.statusCode, offset.json()]).toEqual([
      400,
      { ok: false, error: 'bad agent search: offset must be an integer 0..99' },
    ]);
    const top = await post(served, { ...body, top: 11 });
    expect(top.json()).toEqual({
      ok: false,
      error: 'bad agent search: top must be an integer 1..10',
    });
    const league = await post(served, { ...body, league: 'Standard' });
    expect(league.json()).toEqual({ ok: false, error: 'bad agent search: unknown field "league"' });
    await served.app.close();
  });
});

describe('search game', () => {
  it('poe2 with no poe2League answers 503 no poe2 league configured with no grant', async () => {
    const ggg = fakeGgg();
    const served = await serve(ggg, { poe2League: null, writable: true });
    const answer = await post(served, { ...fixture().request, game: 'poe2' });
    expect([answer.statusCode, answer.json()]).toEqual([
      503,
      { ok: false, error: 'no poe2 league configured' },
    ]);
    expect(ggg.poe2.bank.requests).toHaveLength(0);
    await served.app.close();
  });
});

describe('search grants', () => {
  it('a fresh PoE2 search on the fake GGG shows one search and one fetch grant at priority agent, origin agent-search, identity own', async () => {
    const ggg = fakeGgg();
    const h = ggg.poe2;
    const served = await serve(ggg, { poe2League: POE2_LEAGUE, writable: true });
    const answer = await post(served, { ...fixture().request, game: 'poe2' });
    expect(answer.statusCode).toBe(200);
    expect(answer.json()).toMatchObject({
      cached: false,
      partial: false,
      spend: { searches: 1, fetches: 1 },
    });
    expect(h.bank.requests.map((r) => [r.family, r.priority, r.origin, r.identity])).toEqual([
      ['search', 'agent', 'agent-search', h.transport.identity.id],
      ['fetch', 'agent', 'agent-search', h.transport.identity.id],
    ]);
    await served.app.close();
  });
});

describe('search rates', () => {
  it('the search door reads its rates through the rates door: the divine the rates door answers prices a non-divine listing, and with no ninja peer every such listing reads null', async () => {
    const divine = 400;
    const answer = AgentRatesAnswerSchema.parse({
      ok: true,
      game: 'poe2',
      league: POE2_LEAGUE,
      fetchedAt: '2026-08-06T07:06:40.000Z',
      unit: 'chaos',
      perDivine: { chaos: divine, exalted: 800 },
      rates: { chaos: 1, divine, exalted: 0.5 },
      ratesFrom: {
        source: 'archived',
        downloadedMs: 1786000000000,
        bodySha256: 'e'.repeat(64),
        overviewId: 7,
      },
    });
    const unusedNinja = (): never => {
      throw new Error('unused');
    };
    const ninja: NonNullable<Peers['ninja']> = {
      view: (league) => ({
        kind: 'missing',
        league,
        reason: 'no-pass',
        fill: 'idle',
        fillWaitMs: null,
        storeReason: null,
      }),
      rateTableOf: unusedNinja,
      priceExchange: unusedNinja,
      toAgentRates: () => answer,
      passAgeMs: () => null,
      uniquesAgeMs: () => null,
    };
    const divinesOf = async (peer: NonNullable<Peers['ninja']> | undefined) => {
      const served = await serve(
        fakeGgg(),
        { poe2League: POE2_LEAGUE, writable: true },
        { ninja: peer },
      );
      const search = await post(served, { ...fixture().request, game: 'poe2' });
      const rates = await served.call({ method: 'GET', url: '/v1/agent/rates?game=poe2' });
      await served.app.close();
      expect(search.statusCode).toBe(200);
      const listings = z.object({ listings: z.array(z.object({ divine: z.number().nullable() })) });
      const ratesBody: unknown = rates.json();
      return {
        divines: listings.parse(search.json()).listings.map((l) => l.divine),
        rates: ratesBody,
      };
    };
    const priced = await divinesOf(ninja);
    const bare = await divinesOf(undefined);
    expect(priced.rates).toMatchObject({ rates: { divine } });
    expect(bare.divines.filter((d) => d === null).length).toBeGreaterThan(
      priced.divines.filter((d) => d === null).length,
    );
  });
});

const jsonOf = (text: string): unknown => {
  const parsed = parseJsonText(text);
  return parsed.ok ? parsed.value : null;
};

describe('search archive line (S34 R8)', () => {
  type Appended = { readonly stream: string; readonly line: string };
  const recorder = (result: 'ok' | 'refused') => {
    const lines: Appended[] = [];
    const appendLine: Extra['appendLine'] = async (stream, line) => {
      lines.push({ stream, line: JSON.stringify(line) });
      return Promise.resolve(
        result === 'ok'
          ? { ok: true, value: { file: 'f', offset: 0, length: 1 } }
          : { ok: false, error: { kind: 'archive', cause: 'io', detail: 'disk gone' } },
      );
    };
    return { lines, appendLine };
  };
  const logs = () => {
    const written: string[] = [];
    const logger = pino(
      { level: 'error' },
      {
        write: (text: string) => {
          written.push(text);
        },
      },
    );
    return { written, logger };
  };

  it('each call appends exactly one line to agent/search with the call status, and a refused append is counted and logged while the answer stays 200', async () => {
    const ok = recorder('ok');
    const served = await serve(
      fakeGgg(),
      { poe2League: POE2_LEAGUE, writable: true },
      {
        appendLine: ok.appendLine,
      },
    );
    const first = await post(served, { ...fixture().request, game: 'poe2' });
    await expect.poll(() => ok.lines.length).toBe(1);
    await served.app.close();
    expect(first.statusCode).toBe(200);
    expect(ok.lines[0]?.stream).toBe('agent/search');
    expect(
      z.object({ door: z.string(), status: z.number() }).parse(jsonOf(ok.lines[0]?.line ?? '{}')),
    ).toEqual({ door: 'search', status: 200 });

    const refused = recorder('refused');
    const log = logs();
    const failing = await serve(
      fakeGgg(),
      { poe2League: POE2_LEAGUE, writable: true },
      {
        appendLine: refused.appendLine,
        logger: log.logger,
      },
    );
    const a = await post(failing, { ...fixture().request, game: 'poe2' });
    const b = await post(failing, { ...fixture().request, game: 'poe2', offset: 1 });
    await expect
      .poll(() => log.written.filter((l) => l.includes('agent archive line not written')).length)
      .toBe(2);
    await failing.app.close();
    expect([a.statusCode, b.statusCode]).toEqual([200, 200]);
    expect(log.written.at(-1)).toContain('"archiveFailures":2');
  });

  it('the session cookie GGG echoes in a refusal never reaches the answer or the archive line', async () => {
    const canary = 'POESESSID-canary-0123456789abcdef';
    const echo = always({
      status: 400,
      headers: { 'content-type': 'application/json' },
      body: new TextEncoder().encode(
        JSON.stringify({ error: { code: 2, message: `bad session ${canary}` } }),
      ),
    });
    const ggg: Ggg = { poe1: gameHarness('poe1', echo), poe2: gameHarness('poe2', echo) };
    const rec = recorder('ok');
    const served = await serve(
      ggg,
      { poe2League: POE2_LEAGUE, writable: true },
      {
        appendLine: rec.appendLine,
        secret: canary,
      },
    );
    const answer = await post(served, { ...fixture().request, game: 'poe2' });
    await expect.poll(() => rec.lines.length).toBe(1);
    await served.app.close();
    expect(answer.statusCode).toBeGreaterThanOrEqual(400);
    expect(answer.body).not.toContain(canary);
    expect(rec.lines[0]?.line).not.toContain(canary);
  });
});

describe('search archive', () => {
  it('a store not writable answers 503 per game before any grant', async () => {
    for (const [game, text] of [
      ['poe2', 'the poe2 archive is unavailable: the archive does not take writes'],
      ['poe1', 'archive unreachable'],
    ] as const) {
      const ggg = fakeGgg();
      const served = await serve(ggg, { poe2League: POE2_LEAGUE, writable: false });
      const body = game === 'poe2' ? { ...fixture().request, game } : fixture().request;
      const answer = await post(served, body);
      expect([answer.statusCode, answer.json()]).toEqual([503, { ok: false, error: text }]);
      expect(ggg[game].bank.requests).toHaveLength(0);
      await served.app.close();
    }
  });
});
