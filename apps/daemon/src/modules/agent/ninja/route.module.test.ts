// @layer module. S34 R23, AC23: the ninja door over the real server, its PoE2 table derived from the recorded pass by the
// pricing package's own builders and priced through S17's uniqueQuote, its PoE1 pass stored as the ninja-poe1 module
// stores one (splitDense, poe1RatesOf) and priced through quotePoe1Ninja; each fixture's request answers its response.
import { readFixture } from '@exile-workbench/config/testing';
import {
  AgentNinjaPricesAnswerSchema,
  AgentNinjaPricesPoe2AnswerSchema,
  CurrencyIdSchema,
  LeagueIdSchema,
  NinjaExchangeOverviewSchema,
  NinjaExchangeTypeSchema,
  NinjaStashOverviewSchema,
  parseJson,
  type NinjaExchangeOverview,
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
import { describe, expect, it, onTestFinished } from 'vitest';
import { z } from 'zod';
import type { DaemonModule, Peers, StoredDense } from '../../../define-module.ts';
import { serveAgent, type Served } from '../agent.testing.ts';
import { agentModule } from '../index.ts';

const FIXTURES = 'packages/pricing/src/ninja/fixtures/';
const CURRENCY_SHA256 = 'e36aedc27fe80e8dd151923d12b4422ad8a89b23d4938d9cf3e097f64f2c02e1';

const parsed = <T>(text: string, schema: z.ZodType<T>, name: string): T => {
  const result = parseJson(text, schema, name);
  if (!result.ok) {
    throw new Error(`${name} does not parse`);
  }
  return result.value;
};

const FixtureSchema = z.looseObject({
  league: z.string(),
  overviewTs: z.int(),
  request: z.json(),
  response: z.json(),
});
const fixture = parsed(
  readFixture('packages/contracts/fixtures/agent/agent-ninja-prices-poe2.json'),
  FixtureSchema,
  'agent-ninja-prices-poe2',
);

const exchange = (file: string): NinjaExchangeOverview =>
  parsed(readFixture(`${FIXTURES}${file}`), NinjaExchangeOverviewSchema, file);
const stash = (file: string) =>
  parsed(readFixture(`${FIXTURES}${file}`), NinjaStashOverviewSchema, file);

/** The pass the fixture names: S8's `ninja/poe2-*` overviews and S17's two unique overviews, stamped overviewTs. */
const poe2View = (): NinjaView => {
  const kinds = parsed(
    readFixture(`${FIXTURES}poe2-exchange-kinds.json`),
    z.record(z.string(), NinjaExchangeOverviewSchema),
    'kinds',
  );
  const currency = exchange('poe2-exchange-currency.json');
  const bodies = [
    { type: 'Currency' as const, overview: currency },
    { type: 'UncutGems' as const, overview: exchange('poe2-exchange-uncut-gems.json') },
    {
      type: 'LineageSupportGems' as const,
      overview: exchange('poe2-exchange-lineage-support-gems.json'),
    },
    ...Object.entries(kinds).map(([type, overview]) => ({
      type: NinjaExchangeTypeSchema.parse(type),
      overview,
    })),
    { type: 'UniqueWeapons' as const, overview: stash('poe2-stash-unique-weapons.json') },
    { type: 'UniqueFlasks' as const, overview: stash('poe2-stash-unique-flasks.json') },
  ];
  const table = derivePriceTable({
    bodies,
    currencySha256: CURRENCY_SHA256,
    tradeTagToRefName: new Map(
      (currency.items ?? []).map((item) => [CurrencyIdSchema.parse(item.id), item.name]),
    ),
    history: [],
  });
  return buildNinjaView({
    league: LeagueIdSchema.parse(fixture.league),
    newestRow: { id: 7, firstDownloadMs: fixture.overviewTs, table },
    heldCurrency: null,
    enabled: true,
    storeReason: null,
    fill: { state: 'idle', waitMs: null },
    wallMs: fixture.overviewTs + 60_000,
  });
};

const Poe1FixtureSchema = z.looseObject({
  overview: z.looseObject({
    currencyOverviews: z.array(z.looseObject({ type: z.string(), lines: z.array(z.json()) })),
    itemOverviews: z.array(z.json()),
  }),
  overviewFetchedAtMs: z.int(),
  request: z.json(),
  response: z.looseObject({ league: z.string() }),
  spike: z.looseObject({ history: z.array(z.json()), request: z.json(), response: z.json() }),
  errors: z.looseObject({ noRates: z.looseObject({ status: z.int(), body: z.json() }) }),
});
const poe1Fixture = parsed(
  readFixture('packages/contracts/fixtures/agent/agent-ninja-prices.json'),
  Poe1FixtureSchema,
  'agent-ninja-prices',
);
const POE1_LEAGUE = LeagueIdSchema.parse(poe1Fixture.response.league);

/**
 * The fixture's overview stored as the ninja-poe1 module stores a pass (`store-pass.ts` storedOf): compact body, split and
 * rated by the pricing package. A live dense body carries the Currency block in `itemOverviews` too (the ninja-poe1
 * fixture `dense-overview.json`), which is where `poe1RatesOf` reads the divine; the agent fixture names it only under
 * `currencyOverviews`, so the stored body carries it in both places.
 */
const poe1Body = (): string => {
  const { overview } = poe1Fixture;
  return JSON.stringify({
    ...overview,
    itemOverviews: [...overview.currencyOverviews, ...overview.itemOverviews],
  });
};

const poe1Stored = (): StoredDense => {
  const { overviewFetchedAtMs: ts } = poe1Fixture;
  const body = poe1Body();
  const split = splitDense(body);
  const from = { source: 'archived', downloadedMs: ts, bodySha256: 'fixture' } as const;
  return {
    id: 805,
    league: POE1_LEAGUE,
    body,
    ts,
    pass: { split, rates: poe1RatesOf(split, from), downloadedMs: ts },
  };
};

type NinjaPoe1Peer = NonNullable<Peers['ninjaPoe1']>;

/** `reads` records each peer read: `asked` (an ask's marking reader) or `latest` (a status read, which answers none). */
const fakePoe1 = (poe1: StoredDense | null, reads: string[] = []): NinjaPoe1Peer => ({
  latest: () => {
    reads.push('latest');
    return null;
  },
  priors: () => [],
  asked: (league) => {
    reads.push('asked');
    return league === POE1_LEAGUE ? poe1 : null;
  },
  passAgeMs: () => null,
});

const agentWith = (view: () => NinjaView, ninjaPoe1: NinjaPoe1Peer): DaemonModule => ({
  ...agentModule,
  start: async (ctx, raw) => {
    const peers: Peers = {
      ...ctx.peers,
      ninja: {
        view,
        rateTableOf,
        priceExchange,
        toAgentRates,
        passAgeMs: () => null,
        uniquesAgeMs: () => null,
      },
      ninjaPoe1,
    };
    const league = LeagueIdSchema.parse(fixture.league);
    return agentModule.start(
      { ...ctx, peers, leagueOf: (game) => (game === 'poe2' ? league : POE1_LEAGUE) },
      raw,
    );
  },
});

/** The real server over the recorded passes; it closes when the test that opened it finishes. */
const serve = async (
  poe1: StoredDense | null = poe1Stored(),
  ninjaPoe1: NinjaPoe1Peer = fakePoe1(poe1),
): Promise<Served> => {
  const s = await serveAgent({ agent: agentWith(poe2View, ninjaPoe1) });
  onTestFinished(async () => s.app.close());
  return s;
};

const post = async (s: Served, body: unknown): Promise<{ status: number; body: unknown }> => {
  const answer = await s.call({
    method: 'POST',
    url: '/v1/agent/ninja/prices',
    headers: { 'content-type': 'application/json' },
    payload: JSON.stringify(body),
  });
  return { status: answer.statusCode, body: answer.json() };
};

describe('agent ninja', () => {
  it("the PoE2 fixture request over the recorded pass equals the fixture's response, 201 items or cluster with poe2 answer 400", async () => {
    const s = await serve();
    const answer = await post(s, fixture.request);
    expect(answer).toEqual({ status: 200, body: fixture.response });
    expect(AgentNinjaPricesPoe2AnswerSchema.safeParse(answer.body).success).toBe(true);

    const item = { key: 'k', kind: 'unique', name: 'Rampart Raptor' };
    const tooMany = await post(s, {
      game: 'poe2',
      purpose: 'price_build',
      items: Array.from({ length: 201 }, () => item),
    });
    const cluster = await post(s, {
      game: 'poe2',
      purpose: 'price_build',
      items: [{ key: 'j', kind: 'cluster', baseType: 'Large Cluster Jewel' }],
    });
    expect([tooMany.status, cluster.status]).toEqual([400, 400]);
    expect(JSON.stringify([tooMany.body, cluster.body])).toMatch(
      /^\[\{"ok":false,"error":"bad agent ninja prices: items must hold at most 200 items"\},\{"ok":false,"error":"bad agent ninja prices: items\[0\]\.kind /u,
    );
  });

  it("the PoE1 fixture request over the recorded pass equals the fixture's response", async () => {
    const s = await serve();
    const answer = await post(s, poe1Fixture.request);
    expect(answer).toEqual({ status: 200, body: poe1Fixture.response });
    expect(AgentNinjaPricesAnswerSchema.safeParse(answer.body).success).toBe(true);
  });

  it("a PoE1 league with no stored pass answers the fixture noRates error, the pass read through the ninja-poe1 peer's marking reader (S23 R25), never its status read", async () => {
    const reads: string[] = [];
    const s = await serve(null, fakePoe1(null, reads));
    const answer = await post(s, {
      purpose: 'price_build',
      items: [{ key: 'Weapon', kind: 'unique', name: 'Kingmaker' }],
    });
    expect(answer).toEqual({
      status: poe1Fixture.errors.noRates.status,
      body: poe1Fixture.errors.noRates.body,
    });
    expect(reads).toEqual(['asked']);
  });
});

describe('agent ninja spike guard (S34 R23)', () => {
  it("the fixture's spike request over the newest pass and the peer's six priors answers the fixture's approx response", async () => {
    const asked: (readonly [string, number])[] = [];
    const stored = poe1Stored();
    const s = await serve(stored, {
      ...fakePoe1(stored),
      priors: (league, n) => {
        asked.push([league, n]);
        return poe1Fixture.spike.history.map((b) => JSON.stringify(b));
      },
    });

    const first = await post(s, poe1Fixture.spike.request);
    const second = await post(s, poe1Fixture.spike.request);

    expect(first).toEqual({ status: 200, body: poe1Fixture.spike.response });
    expect(second).toEqual(first);
    // One index per stored pass: the priors are read once, the six the old NinjaIndex read.
    expect(asked).toEqual([[POE1_LEAGUE, 6]]);
  });
});
