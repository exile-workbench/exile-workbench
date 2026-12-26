// @layer module. S27 R16, AC8: through the clients of both games, a search whose body carries the account filter leaves from home only; a market search follows the chooser.
import { describe, expect, it } from 'vitest';
import { createFakeClock } from '../testing/fake-clock.ts';
import { createTradeClient, type Trade2ClientDeps } from './create.ts';
import { fakeClientDeps } from './games.testing.ts';
import { createFakeBank, createFakeTransport, createMemoryArchive } from './testing.ts';

const LEAGUE = 'Rise of the Abyssal';
const MARKET = '{"query":{"status":{"option":"securable"},"stats":[]}}';
const ACCOUNT =
  '{"query":{"status":{"option":"securable"},"filters":{"trade_filters":{"filters":{"account":{"input":"home#1"}}}}}}';

const rigOf = () => {
  const answer = {
    status: 200,
    headers: { 'content-type': 'application/json' },
    body: new TextEncoder().encode('{"id":"q1","result":[],"total":0}'),
  };
  const transportOf = (id: string) =>
    createFakeTransport(async () => Promise.resolve({ ok: true, value: answer }), {
      id,
      account: 'x#1',
      exit: 'proxied',
    });
  const [home, local] = [transportOf('own'), transportOf('a-1')];
  const asked: unknown[] = [];
  const deps: Trade2ClientDeps = {
    ...fakeClientDeps({
      transport: home,
      bank: createFakeBank(),
      archive: createMemoryArchive(),
      clock: createFakeClock({ wallMs: 1_800_000_000_000 }),
    }),
    others: [local],
    choose: (request) => {
      asked.push([request.game, request.kind]);
      return ['a-1'];
    },
  };
  return { deps, asked, sent: () => [home.calls.length, local.calls.length] };
};

const call = () =>
  ({
    priority: 'background',
    origin: 'shop-watch',
    signal: new AbortController().signal,
    league: LEAGUE,
  }) as const;

describe('own account searches', () => {
  it('ownShopSearch and a search with the account filter go on own and never call the chooser, a market search goes on a-1', async () => {
    for (const game of ['poe1', 'poe2'] as const) {
      const rig = rigOf();
      const client = createTradeClient(rig.deps, { game });
      expect(await client.search({ ...call(), body: ACCOUNT }), game).toMatchObject({ ok: true });
      expect(rig.sent(), game).toEqual([1, 0]);
      expect(rig.asked, game).toEqual([]);
      expect(await client.search({ ...call(), body: MARKET }), game).toMatchObject({ ok: true });
      expect(rig.sent(), game).toEqual([1, 1]);
      expect(rig.asked, game).toEqual([[game, 'search']]);
    }
    const rig = rigOf();
    const client = createTradeClient(rig.deps, { game: 'poe2' });
    const shop = await client.ownShopSearch({
      ...call(),
      account: 'home#1',
      page: { kind: 'first' },
    });
    expect(shop).toMatchObject({ ok: true });
    expect(rig.sent()).toEqual([1, 0]);
    expect(rig.asked).toEqual([]);
  });
});
