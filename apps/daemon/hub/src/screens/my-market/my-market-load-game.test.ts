// @layer unit. S31 AC3, R3: the My market loader's paths, badges and league per game, and the switch that drops the old game's rows.
import type { HubGame } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { noLeagueText } from '../../header-league.ts';
import { fakeDaemon, ok, statusOf, type Reply } from '../../hub-daemon.testing.ts';
import { readErrorText } from '../../shell/api.ts';
import {
  createMyMarketLoader,
  type MyMarketLoaderDeps,
} from '@exile-workbench/contracts/my-market-load';
import { emptyMarketText } from '@exile-workbench/contracts/my-market-view';

const NOW = 1_800_000_000_000;
const LEAGUES = { poe1League: 'Mercenaries', poe2League: 'Standard' } as const;

const marketBody = (): unknown => ({
  ok: true,
  league: 'Mercenaries',
  rows: [
    {
      listingId: 'a1',
      firstSeenMs: NOW - 3_600_000,
      ask: { amount: 5, currency: 'chaos', priceType: '~b/o' },
      band: null,
      status: null,
      checkTs: null,
      comparablesN: null,
      verdict: { action: 'silent', reason: 'not priced yet', target: null },
      nextCut: null,
      deferredUntil: null,
      priced: 'never',
      sold: null,
    },
  ],
});

const answerOf = (status: unknown, path: string): Reply => {
  const route = path.split('?')[0];
  if (route === '/status') {
    return ok(status);
  }
  const items = [{ listingId: 'a1', item: { label: 'PoE1 Boots', sub: null, mods: [] } }];
  return ok(route === '/my-market' ? marketBody() : { ok: true, league: 'Mercenaries', items });
};

const settle = async (): Promise<void> => {
  for (let i = 0; i < 50; i += 1) {
    await Promise.resolve();
  }
};

const loaderOver = (read: MyMarketLoaderDeps['read'], game: HubGame) =>
  createMyMarketLoader({ read, readErrorText, nowMs: () => NOW, game });

const ran = async (game: HubGame, status: unknown) => {
  const { deps, paths } = fakeDaemon((path) => answerOf(status, path));
  const loader = loaderOver(deps.read, game);
  loader.start();
  await settle();
  return { paths, state: loader.state() };
};

describe('My market loader per game', () => {
  it('under poe1 it reads /my-market?game=poe1&league=Mercenaries and the items route with game=poe1, badges shop-watch-poe1 and market-watch-poe1 when they are off, and a switch to poe1 while mounted drops the PoE2 rows before the PoE1 ones paint', async () => {
    const off = statusOf({ ...LEAGUES, workers: ['shop-watch-poe2', 'market-watch-poe2'] });
    const poe1 = await ran('poe1', off);
    expect(poe1.paths).toEqual([
      '/status',
      '/my-market?game=poe1&league=Mercenaries',
      '/hub/data/my-market/items?game=poe1&league=Mercenaries',
    ]);
    expect(poe1.state).toMatchObject({ kind: 'ready', off: ['shop-watch', 'market-watch'] });
    const on = statusOf({ ...LEAGUES, workers: ['shop-watch-poe1', 'market-watch-poe1'] });
    expect((await ran('poe1', on)).state).toMatchObject({ kind: 'ready', off: [] });

    // The switch: the PoE2 loader is disposed, its late answer writes nothing.
    const held = Promise.withResolvers<Reply>();
    const { deps } = fakeDaemon(async (path) => (path === '/status' ? ok(off) : held.promise));
    const poe2 = loaderOver(deps.read, 'poe2');
    poe2.start();
    await settle();
    poe2.dispose();
    held.resolve(ok(marketBody()));
    await settle();
    expect(poe2.state()).toEqual({ kind: 'loading' });
  });

  it('under poe2 the same paths carry game=poe2 and badge the PoE2 workers, and no league or a bad one names the game', async () => {
    const on = statusOf({ ...LEAGUES, workers: ['shop-watch-poe2', 'market-watch-poe2'] });
    const poe2 = await ran('poe2', on);
    expect(poe2.paths).toEqual([
      '/status',
      '/my-market?game=poe2&league=Standard',
      '/hub/data/my-market/items?game=poe2&league=Standard',
    ]);
    expect(poe2.state).toMatchObject({ kind: 'ready', off: [] });
    expect((await ran('poe1', statusOf({ poe1League: '' }))).state).toEqual({ kind: 'no-league' });
    expect((await ran('poe1', statusOf({ poe1League: '..' }))).state).toMatchObject({
      kind: 'error',
      text: 'the PoE1 league ".." is not a league name',
    });
    expect([noLeagueText('poe1'), noLeagueText('poe2')]).toEqual([
      'no PoE1 league is set, pick it here: tray icon, Configure Exile Workbench...',
      'no PoE2 league is set, pick it here: tray icon, Configure Exile Workbench...',
    ]);
    expect([emptyMarketText('poe1'), emptyMarketText('poe2')]).toEqual([
      'no PoE1 listing tracked in this league',
      'no PoE2 listing tracked in this league',
    ]);
  });
});
