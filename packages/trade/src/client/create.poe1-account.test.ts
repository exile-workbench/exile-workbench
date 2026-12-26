// @layer unit. S28 R1, AC1: the PoE1 client's own-shop search and merchant history on PoE1's paths, families and archive game.
import { readFixture } from '@exile-workbench/config/testing';
import { describe, expect, it } from 'vitest';
import type { TransportResponse } from '../bank/types.ts';
import { clickCall, gameHarness, tapeAnswer } from './games.testing.ts';
import { ownShopBody } from './own-shop.ts';
import type { TransportScript } from './testing.ts';
import type { ClientResult } from './types.ts';

const LEAGUE = 'Mercenaries';
const ACCOUNT = 'Seller#1234';

const historyAnswer = (): TransportResponse => ({
  status: 200,
  headers: { 'content-type': 'application/json' },
  body: new TextEncoder().encode(
    readFixture('packages/contracts/fixtures/trade2/history/poe1-shape-synthetic.json'),
  ),
});

// The search tape for a POST, the history tape for a GET.
const byMethod: TransportScript = async (req) =>
  Promise.resolve({
    ok: true,
    value:
      req.method === 'POST'
        ? tapeAnswer('packages/contracts/fixtures/trade/poe1-search.json')
        : historyAnswer(),
  });

const reasonOf = (result: ClientResult<unknown>): string => {
  if (result.ok) {
    return 'ok';
  }
  return result.error.kind === 'refused' ? result.error.reason : result.error.kind;
};

describe('PoE1 own-shop and history', () => {
  it('on league Mercenaries the server sees POST /api/trade/search/Mercenaries with the S12a body byte-equal and GET /api/trade/history/Mercenaries, families search and history, records in archive poe1 trade-search and trade-history with game poe1', async () => {
    const h = gameHarness('poe1', byMethod);
    const page = { kind: 'first' } as const;

    const shop = await h.client.ownShopSearch({
      ...clickCall(),
      league: LEAGUE,
      account: ACCOUNT,
      page,
    });
    const history = await h.client.history({ ...clickCall(), league: LEAGUE });

    expect([shop.ok, history.ok]).toEqual([true, true]);
    expect(h.transport.calls).toEqual([
      { method: 'POST', path: '/api/trade/search/Mercenaries', body: ownShopBody(ACCOUNT, page) },
      { method: 'GET', path: '/api/trade/history/Mercenaries', body: null },
    ]);
    expect(h.bank.requests.map((r) => r.family)).toEqual(['search', 'history']);
    // The store files a record under archive\<game>\trade-<kind> (S22 R7): game and kind are the record's.
    expect(h.archive.records.map((r) => [r.game, r.kind])).toEqual([
      ['poe1', 'search'],
      ['poe1', 'history'],
    ]);
  });

  it('search with a non-securable body still answers not-securable and ownShopSearch is the only PoE1 call sending status any', async () => {
    const h = gameHarness('poe1', byMethod);
    const anyBody =
      '{"query":{"status":{"option":"any"},"type":"Opal Ring"},"sort":{"price":"asc"}}';

    const search = await h.client.search({ ...clickCall(), league: LEAGUE, body: anyBody });
    const shop = await h.client.ownShopSearch({
      ...clickCall(),
      league: LEAGUE,
      account: ACCOUNT,
      page: { kind: 'tail' },
    });

    expect([reasonOf(search), reasonOf(shop)]).toEqual(['not-securable', 'ok']);
    expect(h.transport.calls.map((c) => c.body?.includes('"status":{"option":"any"}'))).toEqual([
      true,
    ]);
  });
});
