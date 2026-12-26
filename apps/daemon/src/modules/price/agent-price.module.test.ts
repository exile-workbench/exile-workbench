// @layer module. S34 R19, R5 (AC19 through the composed module): the price module as registered hands the agent door
// its own paid ask: an agent ask and an overlay POST /price of one key share one flight, every trade call of the run
// (the league-list read of its refusal included) goes at priority agent, origin agent-price, and the price_checks row
// carries origin agent. S42 AC59: the agent ask's own limit of searches.
import { LeagueIdSchema, type PriceRefusal } from '@exile-workbench/contracts';
import type { GameData } from '@exile-workbench/game-data';
import type { TradeClientOf } from '@exile-workbench/trade';
import { describe, expect, it, vi } from 'vitest';
import { limitedPricer } from './agent-limit.testing.ts';
import { countingTrade2, memoryStore } from './ask-testing.ts';
import { priceModule } from './index.ts';
import { lifeRingData, poe1Context } from './poe1-ask.testing.ts';

const NOW_MS = 1_800_000_000_000;
const LEAGUE = LeagueIdSchema.parse('Mercenaries');

const unused = (): never => {
  throw new Error('not used');
};

type Call = {
  readonly kind: 'search' | 'leagues';
  readonly priority: string;
  readonly origin: string;
};

/** The PoE1 client at the trade boundary: the search held until `release`, then GGG's Invalid query. */
const clientOf = () => {
  const calls: Call[] = [];
  const held = Promise.withResolvers<undefined>();
  const client: TradeClientOf<'poe1'> = {
    ...countingTrade2().client,
    stashTabs: unused,
    search: async (input) => {
      calls.push({ kind: 'search', priority: input.priority, origin: input.origin });
      await held.promise;
      return {
        ok: false,
        error: {
          kind: 'trade-error',
          status: 400,
          code: 2,
          message: 'Invalid query',
          class: 'query',
        },
        archived: null,
      };
    },
    leagues: async (input) => {
      calls.push({ kind: 'leagues', priority: input.priority, origin: input.origin });
      return Promise.resolve({
        ok: true,
        value: { answer: [{ id: 'Standard', rules: [] }], ageMs: 0, lastError: null },
        archived: null,
      });
    },
  };
  return {
    client,
    calls,
    release: () => {
      held.resolve(undefined);
    },
  };
};

const contextOf = (poe1: TradeClientOf<'poe1'>) => {
  const store = memoryStore({ readFails: false, nowMs: NOW_MS });
  // Each ask reads ownAccounts once, first (S12a R32): the count tells an ask has started.
  const asks = { n: 0 };
  const ctx = poe1Context(poe1, store, {
    ownAccounts: () => {
      asks.n += 1;
      return [];
    },
  });
  return { ctx, rows: store.rows, asks };
};

describe('agent price through the price module', () => {
  it('an agent ask and an overlay ask of one key share one flight at priority agent origin agent-price, and the price_checks row has origin agent', async () => {
    const trade = clientOf();
    const { ctx, rows, asks } = contextOf(trade.client);
    const started = await priceModule.start(ctx, {});
    await ctx.routes.ready();
    const agentPrice = started.provides?.agentPrice;
    if (agentPrice === undefined) {
      throw new Error('the price module provides no agentPrice');
    }
    // When the agent asks, then the overlay asks the same item while the agent's search is held.
    const agent = agentPrice(
      {
        game: 'poe1',
        league: LEAGUE,
        form: { kind: 'itemText', itemText: 'Rarity: Rare' },
        maxAgeMinutes: 60,
        excludeListingIds: [],
      },
      new AbortController().signal,
    );
    await vi.waitFor(() => {
      expect(trade.calls).toHaveLength(1);
    });
    const overlay = ctx.routes.inject({
      method: 'POST',
      url: '/price',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({ game: 'poe1', itemText: 'Rarity: Rare', unit: 'chaos' }),
    });
    // inject dispatches when awaited: start it, wait until the overlay's ask began, then let its join settle.
    const overlayDone = overlay.then((res) => res);
    await vi.waitFor(() => {
      expect(asks.n).toBe(2);
    });
    // The overlay's cache miss and flight join are a few promise steps; a missed join sends a second search (red).
    for (let step = 0; step < 20; step += 1) {
      await Promise.resolve();
    }
    trade.release();
    const [fromAgent, fromOverlay] = await Promise.all([agent, overlayDone]);
    await started.stop?.();
    await ctx.routes.close();
    // Then one search was sent for both, the run's every call (its league-list read too) as the agent's.
    expect(trade.calls).toEqual([
      { kind: 'search', priority: 'agent', origin: 'agent-price' },
      { kind: 'leagues', priority: 'agent', origin: 'agent-price' },
    ]);
    const refusal: Partial<PriceRefusal> = fromAgent.ok ? {} : fromAgent.error;
    expect([refusal.reason, refusal.spend]).toEqual(['trade-error', { searches: 1, fetches: 0 }]);
    expect(fromOverlay.json<PriceRefusal>()).toEqual(refusal);
    expect(rows.map((row) => [row.kind, row.origin])).toEqual([['refused', 'agent']]);
  });

  it("with no PoE1 pass an agent ladder ask and an overlay unique-candidates ask answer no-rates as before, each reading the pass through the ninja-poe1 peer's marking reader (S23 R25), never its status read", async () => {
    const reads: string[] = [];
    const base = contextOf(clientOf().client).ctx;
    const candidates: GameData = {
      ...lifeRingData(),
      buildInput: () => ({
        ok: true,
        value: {
          kind: 'unique-candidates',
          base: 'Heavy Belt',
          names: ['Headhunter', 'Wurm'],
          rung0Hash: null,
        },
      }),
    };
    const ctx = {
      ...base,
      gameDataOf: () => ({ ok: true, value: candidates }) as const,
      peers: {
        ...base.peers,
        ninjaPoe1: {
          latest: () => {
            reads.push('latest');
            return null;
          },
          priors: () => [],
          asked: () => {
            reads.push('asked');
            return null;
          },
          passAgeMs: () => null,
        },
      },
    };
    const ladder = contextOf(clientOf().client).ctx;
    const ladderCtx = { ...ladder, peers: { ...ctx.peers } };
    const started = await priceModule.start(ctx, {});
    await ctx.routes.ready();
    const overlay = await ctx.routes.inject({
      method: 'POST',
      url: '/price',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({ game: 'poe1', itemText: 'Rarity: Unique', unit: 'chaos' }),
    });
    await started.stop?.();
    await ctx.routes.close();
    expect([overlay.statusCode, overlay.json<PriceRefusal>().reason]).toEqual([503, 'no-rates']);

    const ladderStarted = await priceModule.start(ladderCtx, {});
    await ladderCtx.routes.ready();
    const agentPrice = ladderStarted.provides?.agentPrice;
    if (agentPrice === undefined) {
      throw new Error('the price module provides no agentPrice');
    }
    const agent = await agentPrice(
      {
        game: 'poe1',
        league: LEAGUE,
        form: { kind: 'itemText', itemText: 'Rarity: Rare' },
        maxAgeMinutes: 60,
        excludeListingIds: [],
      },
      new AbortController().signal,
    );
    await ladderStarted.stop?.();
    await ladderCtx.routes.close();
    expect(agent.ok ? null : agent.error.reason).toBe('no-rates');
    expect(reads.length).toBeGreaterThanOrEqual(2);
    expect(reads.filter((read) => read !== 'asked')).toEqual([]);
  });
});

describe('the agent ask', () => {
  it('stops at its own limit of searches, the sweep included', async () => {
    const search = (n: number) => Array.from({ length: n }, () => 'search');
    const full = await (await limitedPricer()).ask();
    expect([full.sent, full.searches]).toEqual([[...search(9), 'sweep', 'sweep'], 11]);
    const five = await (await limitedPricer()).ask(5);
    expect([five.sent, five.searches]).toEqual([[...search(4), 'sweep'], 5]);
    const one = await (await limitedPricer()).ask(1);
    expect([one.sent, one.searches]).toEqual([['search'], 1]);
  });

  it("sends its 5 searches beside a held roll's own retry, 6 in all with the sweep", async () => {
    const { sent, searches } = await (await limitedPricer({ held: true })).ask(5);
    expect([sent.length, sent.at(-1), searches]).toEqual([6, 'sweep', 6]);
  });

  it('with a limit answers its own repeat from the archive and never a full ask, whose row keeps the key of today', async () => {
    const { ask, rows } = await limitedPricer();
    // The site answers from its fourth search on, so every run below is a price the archive may repeat.
    const limited = await ask(5);
    const again = await ask(5);
    expect([limited.cached, again.cached, again.sent]).toEqual([false, true, []]);
    expect((await ask()).cached).toBe(false);
    expect((await ask(4)).cached).toBe(false);
    const keys = rows.filter((row) => row.kind === 'run').map((row) => row.rung0Hash);
    expect([new Set(keys).size, keys[1]]).toEqual([3, 'r1']);
  });
});
