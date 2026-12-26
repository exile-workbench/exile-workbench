// @layer module. S42 R2, R4, R36, AC37, AC58: what the five door routes answer, count and archive, and the same doors asked through
// `agentDoors`, over the daemon's real server, a real trade client on a fake GGG and a hand-driven clock. No request leaves.
import { ListingIdSchema } from '@exile-workbench/contracts';
import type { Bank } from '@exile-workbench/trade';
import { describe, expect, it } from 'vitest';
import {
  hourOf,
  LEAGUES,
  overRoute,
  ringOf,
  said,
  ROUTES,
  searchFixture,
  untilAborted,
  worldOf,
  type Said,
  type World,
} from './doors-peer.testing.ts';

const PRICE = { itemText: 'a rare ring', purpose: 'pob price Ring 1', build: 'b1' } as const;
const NINJA = {
  purpose: 'price_build',
  items: [{ key: 'a', kind: 'unique', name: 'Headhunter', baseType: 'Leather Belt' }],
} as const;
const FILTERS = {
  rarity: 'rare',
  baseType: 'Ruby Ring',
  mods: { explicit: [['+50 to maximum Life']] },
  purpose: 'pob upgrades Ring 1',
} as const;

describe('the door routes', () => {
  it('search: the fixture body, one line with the request, the body and the spend, one search and one fetch in the hour; asked again a replay that sends and counts nothing and writes its own line', async () => {
    const w = await worldOf();
    const { request, response } = searchFixture();
    const first = await overRoute(w, 'search', request);
    expect(first).toEqual({ status: 200, retry: null, body: response });
    expect(await hourOf(w)).toEqual([1, 1]);
    const again = await overRoute(w, 'search', request);
    expect(again.body).toMatchObject({ cached: true, spend: { searches: 0, fetches: 0 } });
    expect([w.sent(), await hourOf(w)]).toEqual([2, [1, 1]]);
    const line = { v: 1, ts: w.clock.wall.now(), door: 'search', status: 200, request, ms: 0 };
    expect(w.lines).toEqual([
      {
        stream: 'agent/search',
        line: { ...line, answer: response, spend: { searches: 1, fetches: 1 } },
      },
      {
        stream: 'agent/search',
        line: { ...line, answer: again.body, spend: { searches: 0, fetches: 0 } },
      },
    ]);
  });

  it('price: the run without shown, one line with the request, the body and the spend, the run counted in the hour', async () => {
    const w = await worldOf();
    const request = { ...PRICE, game: 'poe2' } as const;
    const said = await overRoute(w, 'price', request);
    const { spend, price, rates } = ringOf('poe2');
    expect(said).toMatchObject({ status: 200, retry: null, body: { price, rates, spend } });
    expect(said.body).not.toHaveProperty('shown');
    expect(await hourOf(w)).toEqual([spend.searches, spend.fetches]);
    const line = { v: 1, ts: w.clock.wall.now(), door: 'price', status: 200, request, ms: 0 };
    expect(w.lines).toEqual([
      { stream: 'agent/price', line: { ...line, answer: said.body, spend } },
    ]);
  });

  it('rates, ninja and item filters: answered from memory with no line, no count and nothing sent', async () => {
    const w = await worldOf();
    const rates = await overRoute(w, 'rates', { game: 'poe1' });
    const ninja = await overRoute(w, 'ninja', NINJA);
    const filters = await overRoute(w, 'itemFilters', { ...FILTERS, game: 'poe2' });
    expect([rates.status, ninja.status, filters.status]).toEqual([200, 200, 200]);
    expect(rates.body).toMatchObject({ league: LEAGUES.poe1, rates: { chaos: 1 } });
    expect(ninja.body).toMatchObject({ league: LEAGUES.poe1, prices: [{ key: 'a' }] });
    expect(filters.body).toMatchObject({
      stats: [{ filters: [{ id: 'explicit.stat_3299347043', value: { min: 50 } }] }],
    });
    expect([w.lines, w.sent(), await hourOf(w)]).toEqual([[], 0, [0, 0]]);
  });

  it('a search held past 85 s and a price held past 590 s answer their deadline rows, each archived, with nothing counted', async () => {
    for (const [door, request, ms] of [
      ['search', searchFixture().request, 85_000],
      ['price', PRICE, 590_000],
    ] as const) {
      const entered = Promise.withResolvers<undefined>();
      const w = await worldOf({
        acquire: async (_req, signal) => {
          entered.resolve(undefined);
          await untilAborted(signal);
          return { kind: 'refused', retryAfterMs: 1000, reason: 'wait-bound' };
        },
        price: async (_ask, signal) => {
          entered.resolve(undefined);
          await untilAborted(signal);
          return { ok: false, error: { ok: false, reason: 'stopping', error: 'ended' } };
        },
      });
      const answer = overRoute(w, door, request);
      await entered.promise;
      w.clock.advance(ms);
      const error = `deadline: ${ROUTES[door]} held past ${String(ms / 1000)} s`;
      const body = { ok: false, error };
      expect(await answer).toEqual({ status: 503, retry: null, body });
      expect(w.lines).toMatchObject([
        { stream: `agent/${door}`, line: { status: 503, answer: body, spend: null, ms } },
      ]);
      expect([w.sent(), await hourOf(w)]).toEqual([0, [0, 0]]);
    }
  });

  it('a bank that refuses for 4.2 s answers 429 with Retry-After 5 and nothing sent', async () => {
    const w = await worldOf({
      acquire: async () =>
        Promise.resolve({ kind: 'refused', retryAfterMs: 4200, reason: 'wait-bound' }),
    });
    expect(await overRoute(w, 'search', searchFixture().request)).toEqual({
      status: 429,
      retry: '5',
      body: { ok: false, error: 'budget', retryAfterSec: 5 },
    });
    expect([w.sent(), await hourOf(w)]).toEqual([0, [0, 0]]);
  });
});

const never = (): AbortSignal => new AbortController().signal;
const SEARCH = {
  query: { query: { status: { option: 'securable' }, type: 'Opal Ring' } },
  top: 2,
  purpose: 'pob upgrades Ring 1',
  build: 'b1',
  game: 'poe2',
} as const;

/** Each door asked the same thing over its route and through the peer. */
const PAIRS = {
  search: {
    route: async (w: World) => overRoute(w, 'search', SEARCH),
    peer: async (w: World) => said(await w.doors.search(SEARCH, never())),
  },
  price: {
    route: async (w: World) => overRoute(w, 'price', PRICE),
    peer: async (w: World) => said(await w.doors.price(PRICE, never())),
  },
  rates: {
    route: async (w: World) => overRoute(w, 'rates', { game: 'poe1' }),
    peer: async (w: World) => said(await w.doors.rates({ game: 'poe1' }, never())),
  },
  ninja: {
    route: async (w: World) => overRoute(w, 'ninja', NINJA),
    peer: async (w: World) => said(await w.doors.ninja(NINJA, never())),
  },
  itemFilters: {
    route: async (w: World) => overRoute(w, 'itemFilters', { ...FILTERS, game: 'poe2' }),
    peer: async (w: World) =>
      said(await w.doors.itemFilters({ ...FILTERS, game: 'poe2' }, never())),
  },
} as const;
const DOORS = Object.entries(PAIRS);

/** What a fresh world of `options` shows after one ask: the answer, the archive lines and the hour. */
const shown = async (
  ask: (w: World) => Promise<Said>,
  options: Parameters<typeof worldOf>[0] = {},
) => {
  const w = await worldOf(options);
  const answer = await ask(w);
  return { answer, lines: w.lines, sent: w.sent(), hour: await hourOf(w) };
};

describe('the doors as a peer', () => {
  it('answer the body of their route and count in the same hour', async () => {
    for (const [door, { route, peer }] of DOORS) {
      const [byRoute, byPeer] = [await shown(route), await shown(peer)];
      expect([door, byRoute.answer.status]).toEqual([door, 200]);
      expect([door, byPeer]).toEqual([door, byRoute]);
    }
    const w = await worldOf();
    const fresh = { ...SEARCH, maxAgeMinutes: 0 } as const;
    await overRoute(w, 'search', fresh);
    await w.doors.search(fresh, never());
    expect(await hourOf(w)).toEqual([2, 2]);
    await PAIRS.price.route(w);
    await PAIRS.price.peer(w);
    const { searches, fetches } = ringOf('poe1').spend;
    expect(await hourOf(w)).toEqual([2 + 2 * searches, 2 + 2 * fetches]);
  });

  it('a route and the peer asked the same search at the same moment spend one search and one fetch', async () => {
    const open = Promise.withResolvers<undefined>();
    const entered = Promise.withResolvers<undefined>();
    const acquire: Bank['acquire'] = async (_req, _signal, hooks) => {
      entered.resolve(undefined);
      await open.promise;
      hooks?.onGranted?.();
      return { kind: 'granted' };
    };
    const w = await worldOf({ acquire });
    const byRoute = PAIRS.search.route(w);
    await entered.promise;
    const byPeer = PAIRS.search.peer(w);
    // The peer's own reads before its search are a few promise steps: a second flight would be at the bank by then.
    for (let step = 0; step < 50; step += 1) {
      await Promise.resolve();
    }
    open.resolve(undefined);
    const [first, second] = await Promise.all([byRoute, byPeer]);
    expect(first.body).toMatchObject({ cached: false, spend: { searches: 1, fetches: 1 } });
    expect(second.body).toMatchObject({ cached: true, spend: { searches: 0, fetches: 0 } });
    expect([w.sent(), await hourOf(w), w.lines.length]).toEqual([2, [1, 1], 2]);
  });

  it('a door whose part is off says which, as its route does, and sends, counts and archives nothing', async () => {
    const off = { states: { trade: 'off', price: 'failed', 'ninja-poe1': 'off' } } as const;
    for (const [door, peer] of [
      ['search', 'trade'],
      ['price', 'price'],
      ['rates', 'ninja-poe1'],
      ['ninja', 'ninja-poe1'],
    ] as const) {
      const byPeer = await shown(PAIRS[door].peer, off);
      const body = { ok: false, error: `${ROUTES[door]} is not served: ${peer} is off` };
      expect(byPeer).toEqual({
        answer: { status: 503, retry: null, body },
        lines: [],
        sent: 0,
        hour: [0, 0],
      });
      expect(await shown(PAIRS[door].route, off)).toEqual(byPeer);
    }
  });

  it("a caller who leaves in a bank wait gives the grant back: nothing is sent or counted, and the next caller's search goes", async () => {
    const queue = { waiting: 0, withdrawn: 0 };
    const entered = Promise.withResolvers<undefined>();
    const acquire: Bank['acquire'] = async (_req, signal, hooks) => {
      if (queue.withdrawn === 0) {
        queue.waiting += 1;
        entered.resolve(undefined);
        await untilAborted(signal);
        queue.withdrawn += 1;
        return { kind: 'refused', retryAfterMs: 1000, reason: 'wait-bound' };
      }
      hooks?.onGranted?.();
      return { kind: 'granted' };
    };
    const w = await worldOf({ acquire });
    const caller = new AbortController();
    const left = w.doors.search(SEARCH, caller.signal);
    await entered.promise;
    caller.abort();
    expect((await left).ok).toBe(false);
    expect([queue, w.sent(), await hourOf(w)]).toEqual([{ waiting: 1, withdrawn: 1 }, 0, [0, 0]]);
    const next = await PAIRS.search.peer(w);
    expect([next.status, w.sent(), await hourOf(w)]).toEqual([200, 2, [1, 1]]);
  });

  it('a refusal keeps its kind and its wait, and reads as its route sends it', async () => {
    const acquire: Bank['acquire'] = async () =>
      Promise.resolve({ kind: 'refused', retryAfterMs: 4200, reason: 'wait-bound' });
    const w = await worldOf({ acquire });
    expect(await w.doors.search(SEARCH, never())).toEqual({
      ok: false,
      failure: { kind: 'bank-refused', retryAfterMs: 4200, detail: 'wait-bound' },
    });
    expect(await shown(PAIRS.search.peer, { acquire })).toEqual(
      await shown(PAIRS.search.route, { acquire }),
    );
  });

  it('a request past a bound the types do not hold is the 400 of the route, with nothing sent', async () => {
    const ask = { ...SEARCH, top: 11 } as const;
    const byPeer = await shown(async (w) => said(await w.doors.search(ask, never())));
    expect(byPeer.answer.body).toEqual({
      ok: false,
      error: 'bad agent search: top must be an integer 1..10',
    });
    expect(byPeer).toEqual(await shown(async (w) => overRoute(w, 'search', ask)));
  });
});

describe('a fetched listing', () => {
  const OWN = ListingIdSchema.parse('a'.repeat(64));
  const others = [10, 11, 12, 13, 14, 15, 16, 17].map((chaos, at) => ({
    id: String(at + 1).repeat(64),
    chaos,
  }));
  /** The listing asked about stands at 1 chaos, far under every other. */
  const listed = [{ id: OWN, chaos: 1 }, ...others];
  const item = { shape: 'trade2', listing: { id: OWN, listing: {}, item: {} } } as const;
  const ask = { form: { kind: 'json', item }, purpose: 'pob price L1', maxSearches: 5 } as const;

  it('is priced in both games with its own id excluded', async () => {
    for (const game of ['poe1', 'poe2'] as const) {
      const w = await worldOf({ listed });
      const excludeListingIds = [OWN];
      const priced = said(await w.doors.price({ ...ask, game, excludeListingIds }, never()));
      expect([game, priced]).toMatchObject([
        game,
        {
          status: 200,
          body: { status: 'ok', comparables: 8, form: game === 'poe1' ? 'item' : 'json' },
        },
      ]);
      const fetched = w.paths().filter((path) => path.includes('/fetch/'));
      expect(fetched.length).toBeGreaterThan(0);
      expect(fetched.filter((path) => path.includes(OWN))).toEqual([]);
      // The same ask with nothing left out fetches it: the site does list it.
      const open = await worldOf({ listed });
      await open.doors.price({ ...ask, game }, never());
      expect(open.paths().some((path) => path.includes('/fetch/') && path.includes(OWN))).toBe(
        true,
      );
    }
  });

  it('is still refused by the PoE1 route, and a form past a bound of the wire by the peer, with nothing sent', async () => {
    const w = await worldOf({ listed });
    const route = await overRoute(w, 'price', { item, purpose: 'p' });
    expect(route.status).toBe(400);
    const tooMany = Array.from({ length: 51 }, () => OWN);
    const peer = await w.doors.price({ ...ask, game: 'poe1', excludeListingIds: tooMany }, never());
    expect(said(peer)).toMatchObject({
      status: 400,
      body: { error: 'bad agent price: excludeListingIds must hold at most 50 items' },
    });
    expect([w.sent(), await hourOf(w)]).toEqual([0, [0, 0]]);
  });
});
