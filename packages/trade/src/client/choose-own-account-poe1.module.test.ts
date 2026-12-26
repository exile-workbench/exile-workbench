// @layer module. S28 R1, R11 over S27 R16: PoE1's own-shop search and history leave from home only and never ask the chooser, a PoE1 market search asks it with game poe1.
import { readFixture } from '@exile-workbench/config/testing';
import { CurrencyIdSchema } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { createFakeClock } from '../testing/fake-clock.ts';
import { createTradeClient } from './create.ts';
import { fakeClientDeps } from './games.testing.ts';
import { createFakeBank, createFakeTransport, createMemoryArchive } from './testing.ts';

const LEAGUE = 'Mercenaries';
const MARKET = '{"query":{"status":{"option":"securable"},"stats":[]}}';
const HISTORY = 'packages/contracts/fixtures/trade2/history/poe1-shape-synthetic.json';

const rigOf = () => {
  const answerOf = (body: string) => ({
    status: 200,
    headers: { 'content-type': 'application/json' },
    body: new TextEncoder().encode(body),
  });
  const sent: string[] = [];
  const transportOf = (id: string) =>
    createFakeTransport(
      async (request) => {
        sent.push(`${id} ${request.path}`);
        return Promise.resolve({
          ok: true,
          value: answerOf(
            request.path.includes('/history/')
              ? readFixture(HISTORY)
              : '{"id":"q1","result":[],"total":0}',
          ),
        });
      },
      { id, account: 'x#1', exit: 'proxied' },
    );
  const asked: unknown[] = [];
  const client = createTradeClient(
    {
      ...fakeClientDeps({
        transport: transportOf('own'),
        bank: createFakeBank(),
        archive: createMemoryArchive(),
        clock: createFakeClock({ wallMs: 1_800_000_000_000 }),
      }),
      others: [transportOf('a-1')],
      choose: (request) => {
        asked.push([request.game, request.kind]);
        return ['a-1'];
      },
    },
    { game: 'poe1' },
  );
  return { client, asked, sent };
};

const call = () =>
  ({
    priority: 'background',
    origin: 'shop-watch-poe1',
    signal: new AbortController().signal,
    league: LEAGUE,
  }) as const;

describe('PoE1 own account calls', () => {
  it('ownShopSearch of every page kind and history go on own and never call the chooser, and a market search goes on a-1 with game poe1', async () => {
    const { client, asked, sent } = rigOf();
    const pages = [
      { kind: 'first' },
      { kind: 'after', currency: CurrencyIdSchema.parse('chaos'), amount: 5 },
      { kind: 'tail' },
    ] as const;
    for (const page of pages) {
      const shop = await client.ownShopSearch({ ...call(), account: 'home#1', page });
      expect(shop, page.kind).toMatchObject({ ok: true });
    }
    expect((await client.history(call())).ok).toBe(true);
    const shopPath = `own /api/trade/search/${LEAGUE}`;
    expect(sent).toEqual([shopPath, shopPath, shopPath, `own /api/trade/history/${LEAGUE}`]);
    expect(asked).toEqual([]);

    // The control: the same client's chooser is live.
    expect(await client.search({ ...call(), body: MARKET })).toMatchObject({ ok: true });
    expect(sent.at(-1)).toBe(`a-1 /api/trade/search/${LEAGUE}`);
    expect(asked).toEqual([['poe1', 'search']]);
  });
});
