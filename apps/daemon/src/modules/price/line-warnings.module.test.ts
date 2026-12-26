// @layer module. Never silent, never guess: the lines game data left out of the search reach the price answer as one
// warning naming each line verbatim, through POST /price in both games and the agent door, on a fresh run, a cached one
// and a shared flight, with a price and without one; the stored run keeps the pricing run's own warnings only (the rung-0 hash leaves
// the ignored lines out, so another copy's lines never ride on a hit). The copies are built by the real game data of
// each game, which computes their rung-0 hashes and warnings; the pricing run's run is the paid ask's fake.
import { fileURLToPath } from 'node:url';
import { readFixture } from '@exile-workbench/config/testing';
import {
  ChaosSchema,
  CurrencyIdSchema,
  LeagueIdSchema,
  parseJson,
  PriceRunSchema,
  type Game,
  type PriceAnswer,
  type Result,
} from '@exile-workbench/contracts';
import type { GameData } from '@exile-workbench/game-data';
import { ensureEe2CoreBundle } from '@exile-workbench/game-data/build';
import { ensureAptCoreBundle } from '@exile-workbench/game-data/build-apt';
import type { runPricing } from '@exile-workbench/pricing';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { loadPoe1GameData, openGameData } from '../../start/game-data.ts';
import { agentPriceOf } from './agent-price.ts';
import { memoryStore } from './ask-testing.ts';
import { priceRouteServer, pricedRun, rulesRig, WORLD } from './poe1-ask.testing.ts';
import type { PriceRouteDeps } from './route.ts';

const PORT = 17_868;
const TOKEN = 'e5'.repeat(32);
const GAME_DATA_DIR = fileURLToPath(new URL('../../../../../packages/game-data/', import.meta.url));
const NO_ASKS = 'too few asks';

// PoE1: 11-rare with its chaos suffix replaced by unread suffixes (APT maps them to no stat).
const RARE = readFixture('packages/game-data/test/fixtures/poe1/items/11-rare.txt').replaceAll(
  '\r\n',
  '\n',
);
const EXILE = '{ Suffix Modifier "of Exile" (Tier: 2) — Chaos, Resistance }';
const KNOWN = `${EXILE}\n+29% to Chaos Resistance`;
const ODD = '+29% to Zebra "Resist" <&> {Power}';
const OTHER = 'Grants the Gift of Nothing';
const ELSE = 'Grants the Gift of Something';
const unread = (lines: readonly string[]): string =>
  RARE.replace(KNOWN, lines.map((line) => `${EXILE}\n${line}`).join('\n'));

// PoE2: a sceptre whose granted skill the base type carries, at two skill levels.
const SCEPTRE = readFixture(
  'packages/game-data/test/fixtures/poe2/tfx/sceptre-rare-desecrated-grants-skill.txt',
).replaceAll('\r\n', '\n');
const SKILL = 'Grants Skill: Level 10 Skeletal Warrior Minion (Max Level 13)';
const SKILL_11 = 'Grants Skill: Level 11 Skeletal Warrior Minion (Max Level 13)';

/** Per game: copy A (two lines, one twice, in PoE1), copy B (another line) and the warning each must carry. */
const COPIES = {
  poe1: {
    unit: 'chaos',
    a: unread([ODD, ODD, OTHER]),
    b: unread([ELSE]),
    linesA: `3 lines are not in the search, so the price ignores them: explicit line: ${ODD}; explicit line: ${ODD}; explicit line: ${OTHER}`,
    linesB: `1 line is not in the search, so the price ignores it: explicit line: ${ELSE}`,
  },
  poe2: {
    unit: 'exalted',
    a: SCEPTRE,
    b: SCEPTRE.replace(SKILL, SKILL_11),
    linesA: `1 line is not in the search, so the price ignores it: skill line: ${SKILL}`,
    linesB: `1 line is not in the search, so the price ignores it: skill line: ${SKILL_11}`,
  },
} as const;

/** The pricing run's run without a price: insufficient_data names why in its own warning. */
const insufficientRun = (): Awaited<ReturnType<typeof runPricing>> => {
  const priced = pricedRun();
  if (!priced.ok) {
    throw new Error('the ring run does not parse');
  }
  return {
    ok: true,
    value: {
      ...priced.value,
      status: 'insufficient_data',
      price: null,
      divine: null,
      basis: null,
      band: null,
      warnings: [NO_ASKS],
    },
  };
};

const route = priceRouteServer({ port: PORT, token: TOKEN });

/** POST /price's status and answer. */
const post = async (app: FastifyInstance, body: object) => {
  const reply = await route.post(app, body);
  return { status: reply.statusCode, answer: reply.json<PriceAnswer>() };
};

describe('lines left out of the search reach the price answer', () => {
  const loaded: { [G in Game]: Result<GameData, string> } = {
    poe1: { ok: false, error: 'not loaded' },
    poe2: { ok: false, error: 'not loaded' },
  };
  beforeAll(async () => {
    const aptBundleUrl = await ensureAptCoreBundle();
    loaded.poe1 = await loadPoe1GameData(
      { dir: GAME_DATA_DIR, bundleUrl: aptBundleUrl, aptBundleUrl },
      { debug: () => undefined, info: () => undefined, error: () => undefined },
    );
    loaded.poe2 = await openGameData(
      { dir: GAME_DATA_DIR, bundleUrl: await ensureEe2CoreBundle() },
      () => undefined,
    );
  }, 120_000);
  afterEach(route.closeAll);

  /** Both games' route parts over their real game data, one memory store and one paid ask answering `ran`. */
  const rigOf = (ran: Parameters<typeof rulesRig>[1] = pricedRun) => {
    const store = memoryStore({ readFails: false, nowMs: WORLD.now });
    const { paid, runs } = rulesRig(store, ran);
    const deps: PriceRouteDeps = {
      gameData: loaded.poe2,
      league: () => WORLD.league,
      trade: () => ({ collapse: 'api', currency: null, listed: null }),
      ninja: undefined,
      uniquesOnBase: () => new Map(),
      recordAsk: store.pricing.recordAsk,
      nowMs: () => WORLD.now,
      rng: () => 'r',
      paid,
      poe1: {
        gameData: loaded.poe1,
        league: () => WORLD.league,
        store: { ok: true, value: store.pricing },
        rates: () => null,
        nowMs: () => WORLD.now,
        rng: () => 'c'.repeat(32),
        paid,
      },
    };
    return { deps, rows: store.rows, runs };
  };

  it.each(['poe1', 'poe2'] as const)(
    '%s: copies A and B build inputs under one rung-0 hash, each with its own ignored lines',
    (game) => {
      const built = [COPIES[game].a, COPIES[game].b].map((itemText) => {
        const data = loaded[game];
        const league = LeagueIdSchema.parse('Standard');
        const trade = { collapse: 'api', currency: null, listed: null } as const;
        const out = data.ok
          ? data.value.buildInput({ itemText, unidUnique: null, league, trade })
          : data;
        return out.ok && out.value.kind === 'input' ? out.value : null;
      });

      expect(built[0]?.rung0Hash).toBe(built[1]?.rung0Hash);
      expect(built.map((b) => b?.warnings)).toEqual([[COPIES[game].linesA], [COPIES[game].linesB]]);
    },
  );

  it.each(['poe1', 'poe2'] as const)(
    '%s: a fresh answer and its cached repeat name every ignored line verbatim after S4 own; another copy under the same hash gets only its own lines',
    async (game) => {
      const { unit, a, b, linesA, linesB } = COPIES[game];
      // The run of the asked game: a cache hit needs the rules version of the game the row was run for.
      const { deps, rows } = rigOf(() => {
        const priced = pricedRun();
        return priced.ok ? { ok: true, value: { ...priced.value, game } } : priced;
      });
      const app = await route.serve(deps);

      const fresh = await post(app, { game, itemText: a, unit });
      const cached = await post(app, { game, itemText: a, unit });
      const other = await post(app, { game, itemText: b, unit });

      expect([fresh, cached, other].map((r) => [r.status, r.answer.cached])).toEqual([
        [200, false],
        [200, true],
        [200, true],
      ]);
      expect(fresh.answer.price).not.toBeNull();
      expect([fresh, cached, other].map((r) => r.answer.warnings)).toEqual([
        [linesA],
        [linesA],
        [linesB],
      ]);
      // The stored run keeps the pricing run's own warnings: the lines are the asking copy's, added to each answer.
      const row = rows.find((r) => r.kind === 'run')?.answer ?? '';
      const stored = parseJson(row, PriceRunSchema, 'PriceRun');
      expect(stored.ok && stored.value.warnings).toEqual([]);
    },
  );

  it.each(['poe1', 'poe2'] as const)(
    '%s: two copies under one rung-0 hash asked at once share one run, and each answer names only its own lines',
    async (game) => {
      const { unit, a, b, linesA, linesB } = COPIES[game];
      const held = Promise.withResolvers<undefined>();
      const { deps, runs } = rigOf(async () => {
        await held.promise;
        return pricedRun();
      });
      const app = await route.serve(deps);

      const both = Promise.all([
        post(app, { game, itemText: a, unit }),
        post(app, { game, itemText: b, unit }),
      ]);
      await vi.waitFor(() => {
        expect(runs.n).toBe(1);
      });
      held.resolve(undefined);
      const [first, second] = await both;

      expect(runs.n).toBe(1);
      expect([first.answer.cached, second.answer.cached]).toEqual([false, false]);
      expect([first.answer.warnings, second.answer.warnings]).toEqual([[linesA], [linesB]]);
    },
  );

  it('an answer with no price names the ignored lines after the reason S4 gave', async () => {
    const app = await route.serve(rigOf(insufficientRun).deps);

    const { status, answer } = await post(app, {
      game: 'poe1',
      itemText: COPIES.poe1.a,
      unit: 'chaos',
    });

    expect({ status, price: answer.price, warnings: answer.warnings }).toEqual({
      status: 200,
      price: null,
      warnings: [NO_ASKS, COPIES.poe1.linesA],
    });
  });

  it.each([
    { game: 'poe1', unit: 'chaos' },
    { game: 'poe2', unit: 'exalted' },
  ] as const)(
    '$game: the asks of too few similar items carry the names the game data has, fresh and cached; the stored run keeps the tags',
    async ({ game, unit }) => {
      const { deps, rows } = rigOf(() => {
        const ran = insufficientRun();
        const first = ran.ok ? ran.value.listings[0] : undefined;
        if (!ran.ok || first === undefined) {
          throw new Error('the ring run holds no listing');
        }
        const listings = ['alch', 'exalted', 'no-such-orb'].map((tag, n) => ({
          ...first,
          ...{ amount: 5, chaos: ChaosSchema.parse(n), currency: CurrencyIdSchema.parse(tag) },
        }));
        return { ok: true, value: { ...ran.value, game, listings } };
      });
      const app = await route.serve(deps);

      const fresh = await post(app, { game, itemText: COPIES[game].a, unit });
      const cached = await post(app, { game, itemText: COPIES[game].a, unit });

      expect([fresh.answer.cached, cached.answer.cached]).toEqual([false, true]);
      const named = [
        { amount: 5, currency: 'alch', name: 'Orb of Alchemy' },
        { amount: 5, currency: 'exalted', name: 'Exalted Orb' },
        { amount: 5, currency: 'no-such-orb' },
      ];
      expect([fresh.answer.fewAsks, cached.answer.fewAsks]).toEqual([named, named]);
      expect(rows.find((r) => r.kind === 'run')?.answer).not.toContain('Orb of Alchemy');
    },
  );

  it('the agent door answer carries the ignored lines in its warnings, in both games', async () => {
    const ask = agentPriceOf(rigOf().deps);
    const answers: Result<readonly string[], unknown>[] = [];
    for (const game of ['poe1', 'poe2'] as const) {
      const form = { kind: 'itemText', itemText: COPIES[game].a } as const;
      const asked = { game, league: WORLD.league, form, maxAgeMinutes: 60, excludeListingIds: [] };
      const ran = await ask(asked, new AbortController().signal);
      answers.push(ran.ok ? { ok: true, value: ran.value.warnings } : ran);
    }

    expect(answers).toEqual([
      { ok: true, value: [COPIES.poe1.linesA] },
      { ok: true, value: [COPIES.poe2.linesA] },
    ]);
  });
});
