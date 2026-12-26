// @layer module. D1 (10.12.2026): POST /price through the price module as registered, on the old ladder's recorded
// `oracle-agreed` market. A stat id the PoE2 client's held stats list lacks never reaches any search of the ask (rung 0,
// the count oracle, every relaxed rung): the run is the one of that line unticked, plus a warning naming the line. A
// list holding every id, a short list or none sends today's bytes; every line dead answers the existing refusal. The
// held list is read from the real PoE2 client's memory and never sends.
import { parseJson, PriceAnswerSchema, type Game } from '@exile-workbench/contracts';
import type { PricingInput, RateTable } from '@exile-workbench/pricing';
import { MEMO_FRESH_MS, type TradeClientOf, type Trade2Client } from '@exile-workbench/trade';
import { always, gameHarness } from '@exile-workbench/trade/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { archivedRates, ninjaWith } from '../../ladder-ask.testing.ts';
import type { BaseContext } from '../../define-module.ts';
import { basePeers, storeWith, testModuleContext } from '../../module-context.testing.ts';
import { health, memoryStore } from './ask-testing.ts';
import { priceModule } from './index.ts';
import { deadLineWarning, heldLiveStatIds, MIN_LIVE_STAT_IDS } from './live-stats.ts';
import {
  gameDataOf,
  LEAGUES,
  marketClient,
  NOW_MS,
  recorded,
  statsOf,
} from './recorded-market.testing.ts';

type Stats = PricingInput['stats'];

const unused = (): never => {
  throw new Error('not used');
};

/** Exalted near enough to the market's 100 chaos asks for a currency sweep (S4 R48 looks behind an order error of 50). */
const rates = (): RateTable => archivedRates(NOW_MS, { chaos: 1, divine: 150, exalted: 5 });

const ninjaPoe2 = () => ninjaWith(rates());

/** The client's held stats list: `null` = none held (the read from memory fails as an aborted call does). */
const heldData =
  (ids: readonly string[] | null): Trade2Client['tradeData'] =>
  async () =>
    Promise.resolve(
      ids === null
        ? {
            ok: false,
            error: {
              kind: 'transport',
              cause: 'aborted',
              status: null,
              detail: 'aborted before the call',
              retryAfterMs: null,
            },
            archived: null,
          }
        : {
            ok: true,
            value: {
              answer: {
                result: [
                  {
                    id: 'explicit',
                    label: 'Explicit',
                    entries: ids.map((id) => ({ id, text: id, type: 'explicit' })),
                  },
                ],
              },
              ageMs: 0,
              lastError: null,
            },
            archived: null,
          },
    );

const filler = Array.from(
  { length: MIN_LIVE_STAT_IDS },
  (_, n) => `explicit.stat_filler_${String(n)}`,
);

describe('PoE2 price with the held live stats list', () => {
  const stops: (() => Promise<void>)[] = [];
  afterEach(async () => {
    for (const stop of stops.splice(0).toReversed()) {
      await stop();
    }
  });

  /** The price module over the recorded market, `stats` as the item's lines and `held` as the client's list. */
  const priceRig = async (stats: Stats, held: readonly string[] | null) => {
    const c = recorded();
    const sent: string[] = [];
    const memory = memoryStore({ readFails: false, nowMs: NOW_MS });
    const store: BaseContext['store'] = {
      ...storeWith({
        append: unused,
        appendAnswer: unused,
        appendLine: unused,
        writable: unused,
        read: unused,
      }),
      pricing: { ...memory.pricing, checksByIds: unused, recordMarketWatchRun: unused },
      health: health({ writable: true, nowMs: NOW_MS }),
    };
    const trade2: Trade2Client = { ...marketClient(c, sent), tradeData: heldData(held) };
    const clients: { readonly [G in Game]: TradeClientOf<G> | undefined } = {
      poe1: undefined,
      poe2: trade2,
    };
    const ctx = testModuleContext('price', {
      status: { fail: () => undefined, off: () => undefined },
      leagueOf: (game) => LEAGUES[game],
      poe2League: () => LEAGUES.poe2,
      gameData: { ok: true, value: gameDataOf('poe2', stats) },
      gameDataOf: (game) => ({ ok: true, value: gameDataOf(game, stats) }),
      store,
      storeFor: () => ({ ok: false, error: { code: 'store.unavailable', game: 'poe1' } }),
      peers: { ...basePeers(), trade2, tradeFor: (game) => clients[game], ninja: ninjaPoe2() },
    });
    const started = await priceModule.start(ctx, {});
    await ctx.routes.ready();
    stops.push(
      async () => started.stop?.(),
      async () => ctx.routes.close(),
    );
    const answer = await ctx.routes.inject({
      method: 'POST',
      url: '/price',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({ game: 'poe2', itemText: 'Rarity: Rare', unit: 'exalted' }),
    });
    return { status: answer.statusCode, body: answer.body, sent };
  };

  const warningsOf = (body: string): readonly string[] => {
    const parsed = parseJson(body, PriceAnswerSchema, 'PriceAnswer');
    return parsed.ok ? parsed.value.warnings : ['unparsed'];
  };

  const base = statsOf(recorded());
  const ids = base.flatMap((s) => s.tradeIds);
  const deadId = ids[0] ?? '';
  // A line 1.0 removed, beside the recorded three: the recorded market still walks rung 0, the oracle and a drop.
  const removed = {
    ...(base[0] ?? unused()),
    tradeIds: ['explicit.stat_9999999999'],
    text: 'Removed',
  };

  it('drops a dead id from every search of the ask (rung 0, oracle, relaxed rung, its currency sweep) as if its line were unticked, with a warning naming the line', async () => {
    const guarded = await priceRig([...base, removed], [...ids, ...filler]);
    const unticked = await priceRig([...base, { ...removed, disabled: true }], null);

    expect(guarded.status).toBe(200);
    expect(guarded.sent).toHaveLength(4);
    expect(guarded.sent[3]).toContain('"price":{"option":');
    expect(guarded.sent.filter((body) => body.includes('stat_9999999999'))).toEqual([]);
    expect(guarded.sent).toEqual(unticked.sent);
    expect(warningsOf(guarded.body)).toEqual([
      ...warningsOf(unticked.body),
      deadLineWarning('Removed'),
    ]);
  });

  it('a list holding every id, a short list and no list send the same bytes as today', async () => {
    const today = await priceRig(base, null);
    const all = await priceRig(base, [...ids, ...filler]);
    const short = await priceRig(base, ids.slice(1));
    expect(today.status).toBe(200);
    expect(today.sent.some((body) => body.includes(deadId))).toBe(true);
    expect(all).toEqual(today);
    expect(short).toEqual(today);
  });

  it('every line dead answers the existing no-sendable-stat refusal with no search', async () => {
    const refused = await priceRig(base, filler);
    expect(refused.sent).toEqual([]);
    expect(refused.status).toBe(400);
    expect(refused.body).toContain('no stat the ladder can search');
  });
});

/** GET /api/trade2/data/stats as GGG answers it: groups of entries. */
const statsAnswer = (ids: readonly string[]) => ({
  status: 200,
  headers: { 'content-type': 'application/json' },
  body: new TextEncoder().encode(
    JSON.stringify({
      result: [
        { id: 'pseudo', label: 'Pseudo', entries: [] },
        {
          id: 'explicit',
          label: 'Explicit',
          entries: ids.map((id) => ({ id, text: id, type: 'explicit' })),
        },
      ],
    }),
  ),
});

const SHORT = ['explicit.stat_3299347043', 'explicit.stat_3372524247'] as const;
const fullList = [...SHORT, ...filler] as const;
const call = { priority: 'click', origin: 'overlay' } as const;

describe('heldLiveStatIds over the real PoE2 client', () => {
  it('sends nothing: none held before a read, the read list after one up to the client freshness, none after it (W4)', async () => {
    const h = gameHarness('poe2', always(statsAnswer(fullList)));
    const held = heldLiveStatIds(h.client.tradeData);
    expect(await held()).toBeNull();
    expect(h.transport.calls).toHaveLength(0);
    const read = await h.client.tradeData({
      ...call,
      name: 'stats',
      signal: new AbortController().signal,
    });
    expect(read.ok).toBe(true);
    expect(h.transport.calls).toHaveLength(1);
    expect((await held())?.ids).toEqual(new Set(fullList));
    // A list read before a patch must not outlive the trade cache's freshness: new ids would be dropped as dead.
    h.clock.advance(MEMO_FRESH_MS - 1);
    expect((await held())?.ids.size).toBe(fullList.length);
    h.clock.advance(1);
    expect(await held()).toBeNull();
    expect(h.transport.calls).toHaveLength(1);
  });

  it('a short list held is no list', async () => {
    const h = gameHarness('poe2', always(statsAnswer(SHORT)));
    await h.client.tradeData({ ...call, name: 'stats', signal: new AbortController().signal });
    expect(await heldLiveStatIds(h.client.tradeData)()).toBeNull();
  });
});
