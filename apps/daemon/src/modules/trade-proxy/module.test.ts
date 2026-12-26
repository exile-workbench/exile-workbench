// @layer module. S22 R10 (fix round W2): the module wires APT's /trade routes to tradeFor('poe1') and leagueOf('poe1'), never PoE2's client or league.
import { LeagueIdSchema, type Game } from '@exile-workbench/contracts';
import type { TradeClientOf } from '@exile-workbench/trade';
import { always, gameHarness, tapeAnswer } from '@exile-workbench/trade/testing';
import { describe, expect, it } from 'vitest';
import { basePeers, testModuleContext } from '../../module-context.testing.ts';
import { tradeProxyModule } from './index.ts';

const POE1_SEARCH = 'packages/contracts/fixtures/trade/poe1-search.json';
const SECURABLE = '{"query":{"status":{"option":"securable"},"type":"Opal Ring"}}';

// PoE1's league Mercenaries, PoE2's Dawn; only PoE1 has a client, over a fake transport answering the search fixture.
const startedProxy = async () => {
  const poe1 = gameHarness('poe1', always(tapeAnswer(POE1_SEARCH)));
  const clients: { readonly [G in Game]: TradeClientOf<G> | undefined } = {
    poe1: poe1.client,
    poe2: undefined,
  };
  const leagues: Readonly<Record<Game, string>> = { poe1: 'Mercenaries', poe2: 'Dawn' };
  const ctx = testModuleContext('trade-proxy', {
    leagueOf: (game) => LeagueIdSchema.parse(leagues[game]),
    poe2League: () => LeagueIdSchema.parse(leagues.poe2),
    peers: { ...basePeers(), tradeFor: (game) => clients[game] },
  });
  await tradeProxyModule.start(ctx, {});
  const search = async (league: string) =>
    ctx.routes.inject({
      method: 'POST',
      url: `/trade/search/${league}`,
      headers: { 'content-type': 'application/json' },
      payload: SECURABLE,
    });
  return { search, sent: poe1.transport.calls };
};

describe('AC9: the /trade routes over the PoE1 client and league', () => {
  it('POST /trade/search/Dawn answers 400 code 2 this overlay prices Mercenaries only and sends nothing', async () => {
    const r = await startedProxy();

    const answer = await r.search('Dawn');

    expect([answer.statusCode, answer.json()]).toEqual([
      400,
      { error: { code: 2, message: 'this overlay prices Mercenaries only' } },
    ]);
    expect(r.sent).toEqual([]);
  });

  it('POST /trade/search/Mercenaries reaches the PoE1 client and answers 200', async () => {
    const r = await startedProxy();

    const answer = await r.search('Mercenaries');

    expect(answer.statusCode).toBe(200);
    expect(r.sent.map((s) => s.path)).toEqual(['/api/trade/search/Mercenaries']);
  });
});
