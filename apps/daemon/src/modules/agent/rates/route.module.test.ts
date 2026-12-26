// @layer module. S34 R22, R5, AC22, AC5, AC26: the rates door over the real server and guards, its tables built from
// recorded passes by the pricing package's own builders; the bank and trade spies see nothing.
import { readFixture } from '@exile-workbench/config/testing';
import {
  AgentRatesAnswerSchema,
  AgentRatesPoe1AnswerSchema,
  CurrencyIdSchema,
  LeagueIdSchema,
  NinjaExchangeOverviewSchema,
  NinjaExchangeTypeSchema,
  RatesFromSchema,
  parseJson,
  type LeagueId,
  type NinjaExchangeOverview,
  type RatesFrom,
} from '@exile-workbench/contracts';
import {
  buildNinjaView,
  derivePriceTable,
  poe1RatesOf,
  priceExchange,
  rateTableOf,
  splitDense,
  toAgentRates,
  type NinjaView,
} from '@exile-workbench/pricing';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { z } from 'zod';
import type { DaemonModule, Peers, StoredDense } from '../../../define-module.ts';
import { POE1_LEAGUE, serveAgent, type Served } from '../agent.testing.ts';
import { agentModule } from '../index.ts';

const FIXTURES = 'packages/pricing/src/ninja/fixtures/';
const POE2_LEAGUE = LeagueIdSchema.parse('Forbidden Rites');
const CURRENCY_SHA256 = 'e36aedc27fe80e8dd151923d12b4422ad8a89b23d4938d9cf3e097f64f2c02e1';
const OVERVIEW_TS = 1_786_000_000_000;
const POE1_ARCHIVED_MS = 1_789_632_000_000;

const parsed = <T>(text: string, schema: z.ZodType<T>, name: string): T => {
  const result = parseJson(text, schema, name);
  if (!result.ok) {
    throw new Error(`${name} does not parse`);
  }
  return result.value;
};

const overviewOf = (file: string): NinjaExchangeOverview =>
  parsed(readFixture(`${FIXTURES}${file}`), NinjaExchangeOverviewSchema, file);

/** The pass agent-rates-poe2.json describes: S8's `ninja/poe2-*` overviews, stamped OVERVIEW_TS, row id 7. */
const poe2View = (): NinjaView => {
  const kinds = parsed(
    readFixture(`${FIXTURES}poe2-exchange-kinds.json`),
    z.record(z.string(), NinjaExchangeOverviewSchema),
    'kinds',
  );
  const bodies = [
    { type: 'Currency' as const, overview: overviewOf('poe2-exchange-currency.json') },
    { type: 'UncutGems' as const, overview: overviewOf('poe2-exchange-uncut-gems.json') },
    {
      type: 'LineageSupportGems' as const,
      overview: overviewOf('poe2-exchange-lineage-support-gems.json'),
    },
    ...Object.entries(kinds).map(([type, overview]) => ({
      type: NinjaExchangeTypeSchema.parse(type),
      overview,
    })),
  ];
  const tradeTagToRefName = new Map(
    (bodies[0]?.overview.items ?? []).map((item) => [CurrencyIdSchema.parse(item.id), item.name]),
  );
  const table = derivePriceTable({
    bodies,
    currencySha256: CURRENCY_SHA256,
    tradeTagToRefName,
    history: [],
  });
  return buildNinjaView({
    league: POE2_LEAGUE,
    newestRow: { id: 7, firstDownloadMs: OVERVIEW_TS, table },
    heldCurrency: null,
    enabled: true,
    storeReason: null,
    fill: { state: 'idle', waitMs: null },
    wallMs: OVERVIEW_TS + 60_000,
  });
};

/** A stored PoE1 dense pass through the price check's own split and rate table. */
const poe1Stored = (league: LeagueId, divine: number): StoredDense => {
  const body = JSON.stringify({
    itemOverviews: [
      {
        type: 'Currency',
        lines: [
          { name: 'Chaos Orb', chaos: 1 },
          { name: 'Divine Orb', chaos: divine },
        ],
      },
    ],
  });
  const split = splitDense(body);
  const from: RatesFrom = RatesFromSchema.parse({
    source: 'archived',
    downloadedMs: POE1_ARCHIVED_MS,
    bodySha256: CURRENCY_SHA256,
    overviewId: 805,
  });
  return {
    id: 805,
    league,
    body,
    ts: POE1_ARCHIVED_MS,
    pass: { split, rates: poe1RatesOf(split, from), downloadedMs: POE1_ARCHIVED_MS },
  };
};

type Fakes = {
  readonly view?: (league: LeagueId | null) => NinjaView;
  readonly latest?: (league: LeagueId) => StoredDense | null;
  /** Each read of the ninja-poe1 peer, `asked` (an ask's marking reader) or `latest` (a status read). */
  readonly reads?: string[];
};

const bankAcquire = vi.fn();
const tradeFor = vi.fn();

/** The real agent module with the ninja peers, a PoE2 league and the bank and trade spies put on its context. */
const agentWith = (fakes: Fakes): DaemonModule => ({
  ...agentModule,
  start: async (ctx, raw) => {
    const peers: Peers = {
      ...ctx.peers,
      bankAcquire,
      tradeFor,
      ninja: {
        view: fakes.view ?? (() => poe2View()),
        rateTableOf,
        priceExchange,
        toAgentRates,
        passAgeMs: () => null,
        uniquesAgeMs: () => null,
      },
      ninjaPoe1: {
        latest: () => {
          fakes.reads?.push('latest');
          return null;
        },
        priors: () => [],
        asked: (league) => {
          fakes.reads?.push('asked');
          return (fakes.latest ?? ((at) => poe1Stored(at, 200)))(league);
        },
        passAgeMs: () => null,
      },
    };
    return agentModule.start(
      {
        ...ctx,
        peers,
        leagueOf: (game) => (game === 'poe2' ? POE2_LEAGUE : (ctx.leagueOf?.(game) ?? null)),
      },
      raw,
    );
  },
});

/** The real server with the fakes; it closes when the test that opened it finishes. */
const serve = async (fakes: Fakes = {}): Promise<Served> => {
  const s = await serveAgent({ agent: agentWith(fakes) });
  onTestFinished(async () => {
    await s.app.close();
    vi.clearAllMocks();
  });
  return s;
};
const rates = async (s: Served, query = ''): Promise<{ status: number; body: unknown }> => {
  const answer = await s.call({ method: 'GET', url: `/v1/agent/rates${query}` });
  return { status: answer.statusCode, body: answer.json() };
};

// Every RatesFrom source: S37 widens the enum, and this map then stops compiling until the new values are listed.
const SOURCES = Object.values({
  archived: 'archived',
  'cx-digest': 'cx-digest',
  held: 'held',
  'trade-exchange': 'trade-exchange',
} as const satisfies { readonly [K in RatesFrom['source']]: K });

describe('agent rates', () => {
  it("a PoE1 pass answers ratesResponse's shape with the pass's numbers, no servable pass answers 503 no rates archived for the configured league, game poe2 parses as AgentRatesAnswer with no PoE1 number, and ratesFrom.source passes through every value", async () => {
    const s = await serve();
    const poe1 = await rates(s);
    expect(poe1).toEqual({
      status: 200,
      body: {
        ok: true,
        league: POE1_LEAGUE,
        fetchedAt: '2026-09-17T08:00:00.000Z',
        rates: { chaos: 1, divine: 200 },
      },
    });
    expect(AgentRatesPoe1AnswerSchema.safeParse(poe1.body).success).toBe(true);

    const fixture = parsed(
      readFixture('packages/contracts/fixtures/agent/agent-rates-poe2.json'),
      z.looseObject({ response: z.json() }),
      'agent-rates-poe2',
    );
    const poe2 = await rates(s, '?game=poe2');
    expect(poe2).toEqual({ status: 200, body: fixture.response });
    expect(AgentRatesAnswerSchema.safeParse(poe2.body).success).toBe(true);
    expect(JSON.stringify(poe2.body)).not.toContain('"divine":200');
    await s.app.close();

    for (const source of SOURCES) {
      const view = poe2View();
      const s2 = await serve({
        view: () => (view.kind === 'ready' ? { ...view, from: { ...view.from, source } } : view),
      });
      const answer = await rates(s2, '?game=poe2');
      expect(
        RatesFromSchema.parse(
          z.looseObject({ ratesFrom: z.unknown() }).parse(answer.body).ratesFrom,
        ).source,
      ).toBe(source);
      await s2.app.close();
    }

    const none = await serve({ latest: () => null });
    expect(await rates(none)).toEqual({
      status: 503,
      body: { ok: false, error: 'no rates archived for the configured league' },
    });
    await none.app.close();
    const noDivine = await serve({ latest: (league) => poe1Stored(league, 20) });
    expect((await rates(noDivine)).status).toBe(503);
  });

  it("a PoE1 rates ask with no pass reads the pass through the ninja-poe1 peer's marking reader (S23 R25), never its status read, and answers the same 503", async () => {
    const reads: string[] = [];
    const s = await serve({ latest: () => null, reads });
    expect(await rates(s)).toEqual({
      status: 503,
      body: { ok: false, error: 'no rates archived for the configured league' },
    });
    expect(reads).toEqual(['asked']);
  });

  it('a PoE2 view with no pass answers 503 with its reason, a bad game or a league member 400 with the rates prefix', async () => {
    const s = await serve({
      view: (league) =>
        buildNinjaView({
          league,
          newestRow: null,
          heldCurrency: null,
          enabled: true,
          storeReason: null,
          fill: { state: 'idle', waitMs: null },
          wallMs: OVERVIEW_TS,
        }),
    });
    expect(await rates(s, '?game=poe2')).toEqual({
      status: 503,
      body: {
        ok: false,
        error: 'no fresh poe2 rates (divine, exalted): no servable PoE2 overview of the league',
      },
    });
    expect(await rates(s, '?game=poe3')).toEqual({
      status: 400,
      body: { ok: false, error: 'bad agent rates: game must be "poe1" or "poe2", not "poe3"' },
    });
    expect(await rates(s, '?league=Allflame')).toEqual({
      status: 400,
      body: { ok: false, error: 'bad agent rates: unknown query member "league"' },
    });
  });
});

describe('no grant', () => {
  it('rates, ninja and item filters ask no grant and the fake GGG sees no request', async () => {
    const s = await serve();
    const answers = await Promise.all([
      s.call({ method: 'GET', url: '/v1/agent/rates' }),
      s.call({ method: 'GET', url: '/v1/agent/rates?game=poe2' }),
      s.call({
        method: 'POST',
        url: '/v1/agent/ninja/prices',
        headers: { 'content-type': 'application/json' },
        payload: JSON.stringify({
          game: 'poe2',
          purpose: 'price_build',
          items: [{ key: 'k', kind: 'gem', name: 'Uncut Skill Gem', level: 20 }],
        }),
      }),
      s.call({
        method: 'POST',
        url: '/v1/agent/item/filters',
        headers: { 'content-type': 'application/json' },
        payload: JSON.stringify({ rarity: 'rare', mods: {}, purpose: 'p' }),
      }),
    ]);
    expect(answers.map((a) => a.statusCode).slice(0, 3)).toEqual([200, 200, 200]);
    expect(bankAcquire).not.toHaveBeenCalled();
    expect(tradeFor).not.toHaveBeenCalled();
  });
});
