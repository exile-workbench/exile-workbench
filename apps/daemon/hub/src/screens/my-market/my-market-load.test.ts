// @layer unit. S15b AC14-AC18, R14-R18: the My market loader's reads, newest-request rule, unmount rule, banner rule and worker Badges, over a fake read of hubRead's type.
import { readFileSync } from 'node:fs'; // eslint-disable-line no-restricted-imports, local/unit-layer-io -- a read only: the contracts' own status fixture, as the shell's tests read it
import { join } from 'node:path';
import { ListingIdSchema, MyMarketAnswerSchema, parseJsonText } from '@exile-workbench/contracts';
import type { HubRead } from '../../shell/api.ts';
import { readErrorText } from '../../shell/api.ts';
import { describe, expect, it } from 'vitest';
import type { z } from 'zod';
import {
  createMyMarketLoader,
  type MyMarketState,
} from '@exile-workbench/contracts/my-market-load';

const NOW = 1_793_440_800_000;
const LEAGUE = 'Standard';
const MARKET = `/my-market?league=${LEAGUE}`;
const ITEMS = `/hub/data/my-market/items?league=${LEAGUE}`;

const STATUS_FIXTURE = join(
  import.meta.dirname,
  '../../../../../../packages/contracts/fixtures/status/m1.json',
);

type Worker = { readonly name: string; readonly enabled: boolean };

const BOTH_ON = [
  { name: 'shop-watch-poe2', enabled: true },
  { name: 'market-watch-poe2', enabled: true },
] as const satisfies readonly Worker[];

// The fixture's status with the league and the workers rows replaced.
const statusBody = (league: string, workers: readonly Worker[]): unknown => {
  const read = parseJsonText(readFileSync(STATUS_FIXTURE, 'utf8'));
  if (!read.ok) {
    throw new Error(`the status fixture is not JSON: ${read.error}`);
  }
  const parsed = read.value;
  const status =
    typeof parsed === 'object' && parsed !== null && 'status' in parsed ? parsed.status : {};
  const base = typeof status === 'object' && status !== null ? status : {};
  const config = 'config' in base && typeof base.config === 'object' ? base.config : {};
  const rows = 'workers' in base && Array.isArray(base.workers) ? base.workers : [];
  const template: unknown = rows[0];
  const templateRow = typeof template === 'object' && template !== null ? template : {};
  return {
    ...base,
    config: { ...config, poe2League: league },
    workers: workers.map((w) => ({ ...templateRow, ...w })),
  };
};

// One row of S12b's my-market answer, as its fixture's unpriced row.
const marketRow = (id: string): unknown => ({
  listingId: id,
  firstSeenMs: NOW - 3_600_000,
  ask: { amount: 2, currency: 'divine', priceType: '~b/o' },
  band: null,
  status: null,
  checkTs: null,
  comparablesN: null,
  verdict: { action: 'silent', reason: 'not priced yet', target: null },
  nextCut: null,
  deferredUntil: null,
  priced: 'never',
  sold: null,
});

const market = (ids: readonly string[]): unknown => ({
  ok: true,
  league: LEAGUE,
  rows: ids.map(marketRow),
});

const items = (ids: readonly string[]): unknown => ({
  ok: true,
  league: LEAGUE,
  items: ids.map((id) => ({ listingId: id, item: { label: `item ${id}`, sub: null, mods: [] } })),
});

type Answer =
  | { readonly kind: 'ok'; readonly body: unknown }
  | Exclude<HubRead<never>, { readonly kind: 'ok' }>;

// A fake of hubRead's type: the handler answers a raw body, parsed here by the caller's schema.
const fakeRead = (
  handler: (path: string) => Answer | Promise<Answer>,
): {
  readonly read: <T>(path: string, schema: z.ZodType<T>) => Promise<HubRead<T>>;
  readonly paths: string[];
} => {
  const paths: string[] = [];
  const read = async <T>(path: string, schema: z.ZodType<T>): Promise<HubRead<T>> => {
    paths.push(path);
    const answer = await handler(path);
    if (answer.kind !== 'ok') {
      return answer;
    }
    const parsed = schema.safeParse(answer.body);
    return parsed.success
      ? { kind: 'ok', status: 200, value: parsed.data }
      : { kind: 'unparsed', detail: parsed.error.message };
  };
  return { read, paths };
};

const ok = (body: unknown): Answer => ({ kind: 'ok', body });

const deferred = (): {
  readonly promise: Promise<Answer>;
  readonly resolve: (a: Answer) => void;
} => {
  let resolve: (a: Answer) => void = () => undefined;
  const promise = new Promise<Answer>((r) => {
    resolve = r;
  });
  return { promise, resolve };
};

const settle = async (): Promise<void> => {
  for (let i = 0; i < 200; i += 1) {
    await Promise.resolve();
  }
};

const loaderOver = (read: ReturnType<typeof fakeRead>['read']) =>
  createMyMarketLoader({ read, readErrorText, nowMs: () => NOW });

const ready = (state: MyMarketState): Extract<MyMarketState, { kind: 'ready' }> => {
  if (state.kind !== 'ready') {
    throw new Error(`expected ready, got ${state.kind}`);
  }
  return state;
};

const ids = (state: MyMarketState): string[] =>
  ready(state).answer.rows.map((row) => row.listingId);

// A handler over mutable answers: status, the my-market ids and the items the route knows.
const scripted = (): {
  readonly fake: ReturnType<typeof fakeRead>;
  readonly set: (patch: { readonly league?: string; readonly market?: readonly string[] }) => void;
} => {
  let league = LEAGUE;
  let rows: readonly string[] = ['a1', 'b2'];
  const fake = fakeRead((path) => {
    if (path === '/status') {
      return ok(statusBody(league, BOTH_ON));
    }
    return path.startsWith('/my-market') ? ok(market(rows)) : ok(items(rows));
  });
  return {
    fake,
    set: (patch) => {
      league = patch.league ?? league;
      rows = patch.market ?? rows;
    },
  };
};

describe('my market loader', () => {
  it('an empty poe2League is no-league after one request, a league reads my-market then hub/data/my-market/items once, a poll with the same ids sends no items request and a new id sends one', async () => {
    const empty = scripted();
    empty.set({ league: '' });
    const none = loaderOver(empty.fake.read);
    none.start();
    await settle();
    expect(none.state()).toEqual({ kind: 'no-league' });
    expect(empty.fake.paths).toEqual(['/status']);

    const { fake, set } = scripted();
    const loader = loaderOver(fake.read);
    loader.start();
    await settle();
    expect(fake.paths).toEqual(['/status', MARKET, ITEMS]);
    const first = ready(loader.state());
    expect(ids(first)).toEqual(['a1', 'b2']);
    expect(first.items.get(ListingIdSchema.parse('a1'))).toEqual({
      label: 'item a1',
      sub: null,
      mods: [],
    });
    expect(first.nowMs).toBe(NOW);

    fake.paths.length = 0;
    loader.poll();
    await settle();
    expect(fake.paths).toEqual([MARKET]);

    set({ market: ['c3', 'a1', 'b2'] });
    fake.paths.length = 0;
    loader.poll();
    await settle();
    expect(fake.paths).toEqual([MARKET, ITEMS]);
    expect(ids(loader.state())).toEqual(['c3', 'a1', 'b2']);
  });

  it('B-W3: a refused items read leaves the new ids out of the map, so the next poll asks again, and an answered null stays asked', async () => {
    let itemsDown = true;
    const fake = fakeRead((path) => {
      if (path === '/status') {
        return ok(statusBody(LEAGUE, BOTH_ON));
      }
      if (path.startsWith('/my-market')) {
        return ok(market(['a1', 'b2']));
      }
      return itemsDown
        ? { kind: 'refused', status: 503, error: null }
        : ok({
            ok: true,
            league: LEAGUE,
            items: [
              { listingId: 'a1', item: { label: 'item a1', sub: null, mods: [] } },
              { listingId: 'b2', item: null },
            ],
          });
    });
    const loader = loaderOver(fake.read);
    loader.start();
    await settle();
    expect(fake.paths).toEqual(['/status', MARKET, ITEMS]);
    const first = ready(loader.state());
    expect(ids(first)).toEqual(['a1', 'b2']);
    expect(first.items.has(ListingIdSchema.parse('a1'))).toBe(false);

    itemsDown = false;
    fake.paths.length = 0;
    loader.poll();
    await settle();
    expect(fake.paths).toEqual([MARKET, ITEMS]);
    const second = ready(loader.state());
    expect(second.items.get(ListingIdSchema.parse('a1'))).toEqual({
      label: 'item a1',
      sub: null,
      mods: [],
    });
    expect(second.items.has(ListingIdSchema.parse('b2'))).toBe(true);

    fake.paths.length = 0;
    loader.poll();
    await settle();
    expect(fake.paths).toEqual([MARKET]);
  });

  it('a poll answer arriving after a later resync answer is dropped', async () => {
    const queue: (Answer | Promise<Answer>)[] = [];
    const fake = fakeRead(async () => queue.shift() ?? ok(items([])));
    const loader = loaderOver(fake.read);
    queue.push(ok(statusBody(LEAGUE, BOTH_ON)), ok(market(['a1'])), ok(items(['a1'])));
    loader.start();
    await settle();
    expect(ids(loader.state())).toEqual(['a1']);

    const pollGate = deferred();
    queue.push(pollGate.promise);
    loader.poll();
    await settle();
    queue.push(ok(statusBody(LEAGUE, BOTH_ON)), ok(market(['r1'])), ok(items(['r1'])));
    loader.resync();
    await settle();
    expect(ids(loader.state())).toEqual(['r1']);
    pollGate.resolve(ok(market(['late'])));
    await settle();
    expect(ids(loader.state())).toEqual(['r1']);
  });

  it('a resync re-reads status, my-market and items, and a read settled after dispose writes no state', async () => {
    const { fake } = scripted();
    const loader = loaderOver(fake.read);
    loader.start();
    await settle();
    fake.paths.length = 0;
    loader.resync();
    await settle();
    expect(fake.paths).toEqual(['/status', MARKET, ITEMS]);

    const gate = deferred();
    const slow = fakeRead(async (path) => (path === '/status' ? gate.promise : ok(market([]))));
    const unmounted = loaderOver(slow.read);
    let changes = 0;
    unmounted.onChange(() => {
      changes += 1;
    });
    unmounted.start();
    await settle();
    unmounted.dispose();
    gate.resolve(ok(statusBody(LEAGUE, BOTH_ON)));
    await settle();
    expect(unmounted.state()).toEqual({ kind: 'loading' });
    expect(changes).toBe(0);
    expect(slow.paths).toEqual(['/status']);
  });

  it('a refused 503 with an ApiError, a down and an unparsed read each set error with readErrorText and no rows, and the next good poll sets ready', async () => {
    const refused: Answer = {
      kind: 'refused',
      status: 503,
      error: { code: 'internal_error', message: 'the market-watch store is not readable' },
    };
    const down: Answer = { kind: 'down', cause: 'the daemon does not answer' };
    const unparsed: Answer = ok({ ok: true, rows: 'not rows' });
    for (const bad of [refused, down, unparsed]) {
      let fail = true;
      const fake = fakeRead((path) => {
        if (path === '/status') {
          return ok(statusBody(LEAGUE, BOTH_ON));
        }
        if (path.startsWith('/my-market')) {
          return fail ? bad : ok(market(['a1']));
        }
        return ok(items(['a1']));
      });
      const loader = loaderOver(fake.read);
      loader.start();
      await settle();
      const state = loader.state();
      expect(state.kind).toBe('error');
      expect(state).not.toHaveProperty('answer');
      const expected = await fakeRead(() => bad).read(MARKET, MyMarketAnswerSchema);
      expect(state).toEqual({ kind: 'error', text: readErrorText(expected), off: [] });
      fail = false;
      loader.poll();
      await settle();
      expect(ids(loader.state())).toEqual(['a1']);
    }
  });

  it('status with market-watch-poe2 disabled and no shop-watch-poe2 row yields both off Badges', async () => {
    const fake = fakeRead((path) => {
      if (path === '/status') {
        return ok(statusBody(LEAGUE, [{ name: 'market-watch-poe2', enabled: false }]));
      }
      return path.startsWith('/my-market') ? ok(market([])) : ok(items([]));
    });
    const loader = loaderOver(fake.read);
    loader.start();
    await settle();
    expect(ready(loader.state()).off).toEqual(['shop-watch', 'market-watch']);
  });
});
