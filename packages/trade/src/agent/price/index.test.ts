// @layer unit. The game splits the ask, the answer is the run's PriceAnswer
// without shown (PoE1 without game, rates, ratesFrom), each refusal maps to the row with the spend the run paid.
import { readFixture } from '@exile-workbench/config/testing';
import {
  AgentPriceItemAnswerPoe1Schema,
  AgentPriceItemAnswerSchema,
  LeagueIdSchema,
  ListingIdSchema,
  parseJson,
  PriceRunSchema,
  toPriceAnswer,
  type Game,
  type PriceAnswer,
  type PriceRefusal,
  type PriceRun,
} from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import type { AgentArchiveLine } from '../archive-line.ts';
import { createHourCounter } from '../hour-counters.ts';
import { toAgentAnswer } from '../refusal.ts';
import {
  runAgentPrice,
  type AgentPriceAsk,
  type AgentPriceDeps,
  type AgentPriceRan,
} from './index.ts';

const LEAGUE = LeagueIdSchema.parse('Dawn');
const SIGNAL = new AbortController().signal;
const SHOWN = { unit: 'chaos', price: null, band: null, info: null } as const;

const runOf = (game: Game) => {
  const parsed = parseJson(
    readFixture('packages/contracts/fixtures/price/run-ring.json'),
    PriceRunSchema,
    'PriceRun',
  );
  if (!parsed.ok) {
    throw new Error('run-ring.json does not parse');
  }
  return { ...parsed.value, game, league: LEAGUE };
};

const answerOf = (game: Game): PriceAnswer =>
  toPriceAnswer(runOf(game), { cached: false, ageMinutes: 0, shown: SHOWN });

type Timer = { readonly at: number; readonly fire: () => void };

const harness = (o: {
  readonly answer: (ask: AgentPriceAsk) => Promise<AgentPriceRan>;
  readonly league?: LeagueIdLike;
}) => {
  const clock = { ms: 0 };
  const timers: Timer[] = [];
  const asks: AgentPriceAsk[] = [];
  const lines: AgentArchiveLine[] = [];
  const counters = {
    search: createHourCounter({ windowMs: 3_600_000, max: 10_000, now: () => clock.ms }),
    fetch: createHourCounter({ windowMs: 3_600_000, max: 10_000, now: () => clock.ms }),
  };
  const deps: AgentPriceDeps = {
    league: () => (o.league === undefined ? LEAGUE : o.league),
    ask: async (ask) => {
      asks.push(ask);
      return o.answer(ask);
    },
    counters,
    monotonic: () => clock.ms,
    setTimer: (ms, fire) => {
      timers.push({ at: clock.ms + ms, fire });
      return () => undefined;
    },
    nowMs: () => 1_800_000_000_000,
    archive: (line) => {
      lines.push(line);
    },
  };
  return { deps, asks, counters, timers, lines };
};
type LeagueIdLike = ReturnType<typeof LeagueIdSchema.parse> | null;

const refusal = (r: Omit<PriceRefusal, 'ok'>): AgentPriceRan => ({
  ok: false,
  error: { ok: false, ...r },
});

describe('price answers', () => {
  it.each([
    { itemText: 'x', purpose: 'p', game: 'poe1' },
    { itemText: 'x', purpose: 'p', game: 'poe2' },
  ] as const)(
    'a $game answer names the lines its price asked for lower than the item has, none when the run lowered none (S4 R13)',
    async (ask) => {
      const { game } = ask;
      const lowerRolls = [{ text: '+2 to Level of all Comet Skills', min: 1 }];
      const ran = async (run: PriceRun) => {
        const value = toPriceAnswer(run, { cached: true, ageMinutes: 5, shown: SHOWN });
        const door = harness({ answer: async () => Promise.resolve({ ok: true, value }) });
        const got = await runAgentPrice(door.deps, ask, SIGNAL);
        return got.ok ? got.answer : null;
      };
      const schema = game === 'poe1' ? AgentPriceItemAnswerPoe1Schema : AgentPriceItemAnswerSchema;

      const lowered = await ran({ ...runOf(game), lowerRolls });

      expect(schema.safeParse(lowered).success).toBe(true);
      expect(lowered).toMatchObject({ lowerRolls });
      expect(await ran(runOf(game))).not.toHaveProperty('lowerRolls');
    },
  );

  it('a PoE2 answer with identical asks that set no price names both groups in their units, one without them does not', async () => {
    const info = { reason: 'dear', asks: [4, 5, 10], low: 26, high: 152, unit: 'exalted' } as const;
    const ran = async (shown: Partial<PriceAnswer['shown']>) => {
      const value = { ...answerOf('poe2'), shown: { ...SHOWN, ...shown } };
      const door = harness({ answer: async () => Promise.resolve({ ok: true, value }) });
      const got = await runAgentPrice(
        door.deps,
        { itemText: 'x', purpose: 'p', game: 'poe2' },
        SIGNAL,
      );
      return got.ok ? got.answer : null;
    };

    const named = await ran({ unit: 'divine', info });

    expect(named).toMatchObject({
      identical: {
        asks: [4, 5, 10],
        unit: 'divine',
        similar: { low: 26, high: 152, unit: 'exalted' },
      },
    });
    expect(AgentPriceItemAnswerSchema.safeParse(named).success).toBe(true);
    expect(await ran({})).not.toHaveProperty('identical');
  });

  it('a PoE2 answer keeps game, rates and ratesFrom as the run carried them, a PoE1 answer has none, both without shown', async () => {
    const poe2 = harness({
      answer: async () => Promise.resolve({ ok: true, value: answerOf('poe2') }),
    });
    const two = await runAgentPrice(
      poe2.deps,
      { itemText: 'x', purpose: 'p', game: 'poe2' },
      SIGNAL,
    );
    expect(two.ok).toBe(true);
    const twoAnswer = two.ok ? two.answer : null;
    expect(AgentPriceItemAnswerSchema.safeParse(twoAnswer).success).toBe(true);
    expect(twoAnswer).toMatchObject({
      game: 'poe2',
      rates: runOf('poe2').rates,
      ratesFrom: runOf('poe2').ratesFrom,
      form: 'itemText',
    });
    expect(twoAnswer).not.toHaveProperty('shown');

    const poe1 = harness({
      answer: async () => Promise.resolve({ ok: true, value: answerOf('poe1') }),
    });
    const one = await runAgentPrice(poe1.deps, { itemText: 'x', purpose: 'p' }, SIGNAL);
    const oneAnswer = one.ok ? one.answer : null;
    expect(AgentPriceItemAnswerPoe1Schema.safeParse(oneAnswer).success).toBe(true);
    expect(
      Object.keys(oneAnswer ?? {}).filter((k) =>
        ['game', 'rates', 'ratesFrom', 'shown'].includes(k),
      ),
    ).toEqual([]);
    expect(poe1.asks.map((a) => [a.game, a.league, a.maxAgeMinutes])).toEqual([
      ['poe1', LEAGUE, 60],
    ]);
    // The run's spend lands in the hour counters.
    const spend = runOf('poe1').spend;
    expect([poe1.counters.search.count(), poe1.counters.fetch.count()]).toEqual([
      spend.searches,
      spend.fetches,
    ]);
  });

  it('a PoE1 item the JSON does not refuse answers D46 400 before any ask, never priced, never rendered', async () => {
    const h = harness({
      answer: async () => Promise.resolve({ ok: true, value: answerOf('poe1') }),
    });
    const item = {
      frameType: 2,
      identified: true,
      explicitMods: [{ description: '+54 to Dexterity' }],
    };
    const out = await runAgentPrice(h.deps, { item, purpose: 'p', maxAgeMinutes: 0 }, SIGNAL);
    expect(out.ok ? out : toAgentAnswer(out.failure).body).toEqual({
      ok: false,
      error:
        'bad agent price: the item form is not priced by this build: send itemText (Advanced Mod Descriptions)',
    });
    expect(h.asks).toEqual([]);
  });

  it('every call appends one agent/price line with its request (purpose, build), status, body and spend', async () => {
    const spend = { searches: 2, fetches: 0 };
    const h = harness({
      answer: async (ask) =>
        Promise.resolve(
          ask.form.kind === 'json'
            ? { ok: true, value: answerOf('poe2') }
            : refusal({ reason: 'rate-limited', error: 'x', retryAfterSec: 60, spend }),
        ),
    });
    const priced = {
      item: { shape: 'character', item: {} },
      purpose: 'price_build',
      build: 'Character2',
      game: 'poe2',
    } as const;
    const refused = { itemText: 'x', purpose: 'price_build' };
    await runAgentPrice(h.deps, priced, SIGNAL);
    await runAgentPrice(h.deps, refused, SIGNAL);
    expect(
      h.lines.map((l) => [l.game, l.stream, l.line.status, l.line.request, l.line.spend]),
    ).toEqual([
      ['poe2', 'agent/price', 200, priced, runOf('poe2').spend],
      ['poe1', 'agent/price', 429, refused, spend],
    ]);
    expect(h.lines[1]?.line.answer).toEqual({
      ok: false,
      error: 'rate limited',
      retryAfterSec: 60,
      spend,
    });
  });
});

describe('a built form (S42 R2, R36)', () => {
  const OWN = ListingIdSchema.parse('a'.repeat(64));
  const form = { kind: 'json', item: { shape: 'trade2', listing: { id: OWN } } } as const;

  it('of either game reaches the ask with its exclusions and its search limit, a wire ask carries no limit, and the line holds the request', async () => {
    for (const [game, named] of [
      ['poe1', 'item'],
      ['poe2', 'json'],
    ] as const) {
      const h = harness({
        answer: async () => Promise.resolve({ ok: true, value: answerOf(game) }),
      });
      const request = {
        game,
        form,
        excludeListingIds: [OWN],
        maxSearches: 5,
        purpose: 'pob price L1',
        build: 'b1',
      } as const;
      const out = await runAgentPrice(h.deps, request, SIGNAL);
      expect(out.ok ? out.answer.form : out.failure).toBe(named);
      expect(h.asks).toEqual([
        { game, league: LEAGUE, form, maxAgeMinutes: 60, excludeListingIds: [OWN], maxSearches: 5 },
      ]);
      expect(h.lines.map((l) => [l.game, l.line.request])).toEqual([[game, request]]);
    }
    const wire = harness({
      answer: async () => Promise.resolve({ ok: true, value: answerOf('poe1') }),
    });
    await runAgentPrice(wire.deps, { itemText: 'x', purpose: 'p' }, SIGNAL);
    expect(wire.asks[0]).not.toHaveProperty('maxSearches');
  });

  it('with a search limit of 0, of a half or of no number answers 400 before any ask', async () => {
    for (const maxSearches of [0, 1.5, Number.NaN]) {
      const h = harness({ answer: async () => Promise.reject(new Error('asked')) });
      const request = { game: 'poe1', form, maxSearches, purpose: 'p' } as const;
      const out = await runAgentPrice(h.deps, request, SIGNAL);
      expect(out.ok ? null : toAgentAnswer(out.failure)).toMatchObject({
        status: 400,
        body: { error: 'bad agent price: maxSearches must be an integer of at least 1' },
      });
      expect(h.asks).toEqual([]);
    }
  });
});

describe('price refusals', () => {
  const bodyOf = async (ran: AgentPriceRan, game?: 'poe2') => {
    const h = harness({ answer: async () => Promise.resolve(ran) });
    const out = await runAgentPrice(
      h.deps,
      game === undefined ? { itemText: 'x', purpose: 'p' } : { itemText: 'x', purpose: 'p', game },
      SIGNAL,
    );
    return out.ok ? null : toAgentAnswer(out.failure, out.spend);
  };

  it('a PoE1 item refusal answers 400 with no route or game prefix, before any ask', async () => {
    const h = harness({ answer: async () => Promise.reject(new Error('asked')) });
    const out = await runAgentPrice(h.deps, { item: { frameType: 3 }, purpose: 'p' }, SIGNAL);
    expect(out.ok ? null : toAgentAnswer(out.failure).body).toEqual({
      ok: false,
      error: 'bad agent price: not a rare item',
    });
    expect(h.asks).toEqual([]);
  });

  it('a PoE2 400 carries the route and game prefix, a refused run that sent 2 searches carries spend, the bank and GGG rows', async () => {
    expect(
      (
        await bodyOf(
          refusal({
            reason: 'unmapped-lines',
            error: 'unmapped lines: explicit line: 12% increased Projectile Range',
          }),
          'poe2',
        )
      )?.body,
    ).toEqual({
      ok: false,
      error:
        'bad agent price: /v1/agent/price/item game poe2: unmapped lines: explicit line: 12% increased Projectile Range',
    });
    const spend = { searches: 2, fetches: 0 };
    expect(
      await bodyOf(refusal({ reason: 'rate-limited', error: 'x', retryAfterSec: 60, spend })),
    ).toEqual({
      status: 429,
      headers: { 'Retry-After': '60' },
      body: { ok: false, error: 'rate limited', retryAfterSec: 60, spend },
    });
    expect(
      (await bodyOf(refusal({ reason: 'budget', error: 'x', retryAfterSec: 41 })))?.body,
    ).toEqual({
      ok: false,
      error: 'budget',
      retryAfterSec: 41,
    });
    expect(
      (
        await bodyOf(
          refusal({
            reason: 'session-refused',
            error: 'trade session refused (401)',
            spend: { searches: 1, fetches: 0 },
          }),
        )
      )?.body,
    ).toEqual({
      ok: false,
      error: 'trade session refused (401)',
      spend: { searches: 1, fetches: 0 },
    });
    expect(
      (await bodyOf(refusal({ reason: 'store-unavailable', error: 'disk gone' })))?.body,
    ).toEqual({
      ok: false,
      error: 'archive unreachable',
    });
  });

  it('a GGG error echoing the session cookie answers without it, trade-error and upstream alike (review W3)', async () => {
    const COOKIE = 'COOKIE-CANARY-7f3e19';
    const run = async (reason: 'trade-error' | 'upstream') => {
      const h = harness({
        answer: async () =>
          Promise.resolve(refusal({ reason, error: `GGG said: POESESSID=${COOKIE} is bad` })),
      });
      const out = await runAgentPrice(
        { ...h.deps, secrets: [COOKIE] },
        { itemText: 'x', purpose: 'p', game: 'poe2' },
        SIGNAL,
      );
      return out.ok ? null : toAgentAnswer(out.failure, out.spend);
    };

    const answers = [await run('trade-error'), await run('upstream')];

    expect(answers.map((a) => a?.status)).toEqual([400, 502]);
    expect(JSON.stringify(answers)).not.toContain(COOKIE);
    expect(JSON.stringify(answers)).not.toContain(COOKIE.slice(0, 12));
  });
  it('no league answers 503 before any ask, PoE1 with no prefix', async () => {
    const h = harness({ answer: async () => Promise.reject(new Error('asked')), league: null });
    const out = await runAgentPrice(h.deps, { itemText: 'x', purpose: 'p' }, SIGNAL);
    expect(out.ok ? null : toAgentAnswer(out.failure).body).toEqual({
      ok: false,
      error: 'no league configured',
    });
    expect(h.asks).toEqual([]);
  });

  it('at 590 s the deadline row answers and the ask signal aborts', async () => {
    const seen: AbortSignal[] = [];
    const h = harness({ answer: async () => new Promise<AgentPriceRan>(() => undefined) });
    const ask = h.deps.ask;
    const deps: AgentPriceDeps = {
      ...h.deps,
      ask: async (a, s) => {
        seen.push(s);
        return ask(a, s);
      },
    };
    const pending = runAgentPrice(deps, { itemText: 'x', purpose: 'p' }, SIGNAL);
    await Promise.resolve();
    expect(h.timers.map((t) => t.at)).toEqual([590_000]);
    h.timers[0]?.fire();
    const out = await pending;
    expect(out.ok ? null : toAgentAnswer(out.failure).body).toEqual({
      ok: false,
      error: 'deadline: /v1/agent/price/item held past 590 s',
    });
    expect(seen[0]?.aborted).toBe(true);
  });
});
