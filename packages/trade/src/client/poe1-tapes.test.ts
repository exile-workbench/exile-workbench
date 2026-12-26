// @layer module. S22 R3, AC3: the PoE1 client replays each tape with the outcome the trade2 client gives for its twin, field for field but the game and the path.
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { Game } from '@exile-workbench/contracts';
import type { TransportResponse } from '../bank/types.ts';
import type { TradeArchiveRecord } from './record.ts';
import type { Trade2Client } from './create.ts';
import type { CallInput } from './types.ts';
import { always, clickCall, gameHarness, tapeAnswer } from './games.testing.ts';
import { silentAnswer, type TransportScript } from './testing.ts';

const POE1 = 'packages/contracts/fixtures/trade/';
const POE1_FAILS = 'packages/trade/src/client/fixtures/poe1/';
const TWINS = 'packages/trade/src/client/fixtures/synthetic/';
const LEAGUE = 'Mercenaries';
const SECURABLE =
  '{"query":{"status":{"option":"securable"},"type":"Opal Ring"},"sort":{"price":"asc"}}';
// The search fixture's first two ids (the fetch tape answers both) and its query id.
const FIXTURE_IDS = [
  'a1b2c3d4e5f6071829304a5b6c7d8e9f00112233445566778899aabbccddeeff',
  '0f1e2d3c4b5a69788796a5b4c3d2e1f00ffeeddccbbaa99887766554433221100',
] as const;
const QUERY_ID = 'Qm4rXk7bT';
const hexId = (n: number): string => n.toString(16).padStart(64, '0');
const idsOf = (count: number): string[] => [
  ...FIXTURE_IDS,
  ...Array.from({ length: count - FIXTURE_IDS.length }, (_, i) => hexId(i + 1)),
];

/** The calls both games' clients answer alike; leagues parses each game's list by its own schema. */
type Calls = {
  readonly client: Pick<Trade2Client, 'search' | 'fetch'> & {
    readonly leagues: (input: CallInput) => Promise<unknown>;
  };
};

/** The PoE1 tape for poe1, its trade2 twin for poe2. */
const twinTape = (game: Game, poe1File: string, twinFile: string): TransportResponse =>
  tapeAnswer(game === 'poe1' ? poe1File : twinFile);

type Scenario = {
  readonly name: string;
  /** Per game: the script of that game's twin tape. */
  readonly script: (game: Game) => TransportScript;
  readonly run: (h: Calls) => Promise<unknown>;
  /** Advanced on the fake clock while the call runs (the timeout). */
  readonly advanceMs?: number;
  /** Each game parses the 200 by its own schema: a shape failure's detail names it. */
  readonly ownSchema?: true;
};

const search = async (h: Calls): Promise<unknown> =>
  h.client.search({ ...clickCall(), league: LEAGUE, body: SECURABLE });

const leagues = async (h: Calls): Promise<unknown> => h.client.leagues(clickCall());

const fetchIds =
  (count: number) =>
  async (h: Calls): Promise<unknown> =>
    h.client.fetch({
      ...clickCall(),
      league: LEAGUE,
      queryId: QUERY_ID,
      ids: idsOf(count),
      parentId: null,
    });

const BAD_SHAPE_LEAGUES = {
  name: 'leagues: a 200 of the wrong shape',
  script: (game) =>
    always(
      twinTape(game, `${POE1_FAILS}poe1-leagues-bad-shape.json`, `${TWINS}synthetic-result-x.json`),
    ),
  run: leagues,
  ownSchema: true,
} as const satisfies Scenario;

// The 200 twins: no trade2 recording carries the PoE1 bodies, so the trade2 client replays the same PoE1 answer (D-S22X-4).
const SCENARIOS: readonly Scenario[] = [
  {
    name: 'search 200',
    script: () => always(tapeAnswer(`${POE1}poe1-search.json`)),
    run: search,
  },
  {
    name: 'fetch 200 with 10 ids',
    script: () => always(tapeAnswer(`${POE1}poe1-fetch.json`)),
    run: fetchIds(10),
  },
  {
    name: 'a partial fetch (chunk 0 answers 200, chunk 1 answers 429)',
    script: (game) => async (req) => {
      const tooMany = twinTape(game, `${POE1_FAILS}poe1-429.json`, `${TWINS}synthetic-429.json`);
      const paid = tapeAnswer(`${POE1}poe1-fetch.json`);
      return Promise.resolve({ ok: true, value: req.path.includes(hexId(9)) ? tooMany : paid });
    },
    run: fetchIds(11),
  },
  {
    name: '429 with retry-after',
    script: (game) =>
      always(twinTape(game, `${POE1_FAILS}poe1-429.json`, `${TWINS}synthetic-429.json`)),
    run: search,
  },
  {
    name: '400 Invalid query for 11 ids',
    script: (game) =>
      always(
        twinTape(
          game,
          `${POE1_FAILS}poe1-400-11-ids.json`,
          'packages/contracts/fixtures/trade2/r6.json',
        ),
      ),
    run: fetchIds(10),
  },
  {
    name: 'a Cloudflare 403 HTML',
    script: (game) =>
      always(twinTape(game, `${POE1_FAILS}poe1-html-403.json`, `${TWINS}synthetic-html-403.json`)),
    run: search,
  },
  {
    name: 'a timeout',
    script: () => silentAnswer,
    run: search,
    advanceMs: 30_000,
  },
  // classifyPoe1Leagues' failure branches against the trade2 leagues read of the same twin (TS-TEST-16).
  {
    name: 'leagues: a Cloudflare 403 HTML',
    script: (game) =>
      always(twinTape(game, `${POE1_FAILS}poe1-html-403.json`, `${TWINS}synthetic-html-403.json`)),
    run: leagues,
  },
  {
    name: 'leagues: 429 with retry-after',
    script: (game) =>
      always(twinTape(game, `${POE1_FAILS}poe1-429.json`, `${TWINS}synthetic-429.json`)),
    run: leagues,
  },
  {
    name: 'leagues: a 401 error body',
    script: (game) =>
      always(twinTape(game, `${POE1_FAILS}poe1-leagues-401.json`, `${TWINS}synthetic-401.json`)),
    run: leagues,
  },
  {
    name: 'leagues: an empty 502',
    script: (game) =>
      always(
        twinTape(game, `${POE1_FAILS}poe1-leagues-502.json`, `${TWINS}synthetic-empty-502.json`),
      ),
    run: leagues,
  },
  BAD_SHAPE_LEAGUES,
] as const;

const ShapeFailure = z.looseObject({
  ok: z.literal(false),
  error: z.looseObject({ cause: z.literal('shape'), detail: z.string() }),
});

/** The outcome with a shape failure's detail dropped where each game names its own schema there. */
const comparable = (scenario: Scenario, outcome: unknown): unknown => {
  const shape = ShapeFailure.safeParse(outcome);
  return scenario.ownSchema === true && shape.success
    ? { ...shape.data, error: { ...shape.data.error, detail: null } }
    : outcome;
};

/** A record without the two members that differ by game. */
const sansGame = (record: TradeArchiveRecord): Readonly<Record<string, unknown>> =>
  Object.fromEntries(Object.entries(record).filter(([key]) => key !== 'game' && key !== 'url'));
const replay = async (game: Game, scenario: Scenario) => {
  const h = gameHarness(game, scenario.script(game));
  const pending = scenario.run(h);
  if (scenario.advanceMs !== undefined) {
    await h.clock.advanceSettled(scenario.advanceMs);
  }
  const outcome = await pending;
  return {
    outcome,
    families: h.bank.requests.map((r) => r.family),
    observed: h.bank.observed,
    records: h.archive.records,
    paths: h.transport.calls.map((c) => c.path),
  };
};

describe('AC3: the PoE1 client replays each tape with the outcome of its trade2 twin', () => {
  it.each(SCENARIOS)(
    '$name gives the outcome, grants, observations and records of the trade2 twin but game and url',
    async (scenario) => {
      const poe1 = await replay('poe1', scenario);
      const poe2 = await replay('poe2', scenario);

      expect(comparable(scenario, poe1.outcome)).toEqual(comparable(scenario, poe2.outcome));
      expect(poe1.families).toEqual(poe2.families);
      expect(poe1.observed).toEqual(poe2.observed);
      expect(poe1.records.map(sansGame)).toEqual(poe2.records.map(sansGame));
      expect(poe1.records.length).toBeGreaterThan(0);
    },
  );

  it('leagues: a 200 of the wrong shape is a shape failure naming the PoE1 leagues schema', async () => {
    const poe1 = await replay('poe1', BAD_SHAPE_LEAGUES);

    const shape = ShapeFailure.safeParse(poe1.outcome);
    expect(
      shape.success ? [shape.data.error.cause, shape.data.error.detail.split(':')[0]] : null,
    ).toEqual(['shape', 'PoE1 leagues answer']);
  });

  it.each(SCENARIOS)(
    '$name archives every PoE1 record with game poe1 and the PoE1 path as its url',
    async (scenario) => {
      const poe1 = await replay('poe1', scenario);

      expect(poe1.records.map((r) => [r.game, r.url])).toEqual(poe1.paths.map((p) => ['poe1', p]));
      expect(poe1.paths.every((p) => /^\/api\/(trade|leagues)/u.test(p))).toBe(true);
    },
  );
});
