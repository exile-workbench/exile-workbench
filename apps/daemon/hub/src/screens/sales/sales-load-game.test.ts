// @layer unit. S31 AC2, R2: the Sales loader's paths, badge, league and texts per game, over a fake read of hubRead's type.
import type { HubGame } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { noLeagueText } from '../../header-league.ts';
import { fakeDaemon, ok, statusOf } from '../../hub-daemon.testing.ts';
import { readErrorText } from '../../shell/api.ts';
import { createSalesLoader } from './sales-load.ts';

const NOW = 1_793_440_800_000;
const DAY = 86_400_000;
const saleRow = (id: string, soldAt: number): unknown => ({
  listingId: id,
  soldAt,
  price: { amount: 3, currency: 'divine' },
  chaosValue: null,
  rates: { divine: null, exalted: null },
  item: { typeLine: 'Two-Toned Boots' },
  stamped: false,
  ask: null,
});

const pageOf = (path: string): unknown => {
  const second = path.includes('before=');
  const rows = second ? [saleRow('a2', NOW - 2 * DAY)] : [saleRow('a1', NOW - DAY)];
  return { ok: true, league: 'Mercenaries', rows, next: second ? null : 'c1' };
};

// A loader of `game` over a daemon that answers `status` and two ledger pages.
const ran = async (o: { readonly game: HubGame; readonly status: unknown }) => {
  const { deps, paths } = fakeDaemon((path) => ok(path === '/status' ? o.status : pageOf(path)));
  const loader = createSalesLoader({
    read: deps.read,
    readErrorText,
    nowMs: () => NOW,
    game: o.game,
  });
  loader.start();
  for (let i = 0; i < 50; i += 1) {
    await Promise.resolve();
  }
  return { paths, state: loader.state() };
};

describe('Sales loader per game', () => {
  it('under poe1 the paths read /sales?game=poe1&league=Mercenaries&limit=500 then each page with its cursor, the badge key is sales-watch-poe1, an empty poe1League paints no-league and a bad one names the PoE1 league, and under poe2 the same paths with game=poe2 added and badge sales-watch-poe2', async () => {
    const leagues = { poe1League: 'Mercenaries', poe2League: 'Standard' };
    const poe1 = await ran({
      game: 'poe1',
      status: statusOf({ ...leagues, workers: ['sales-watch-poe2'] }),
    });
    expect(poe1.paths).toEqual([
      '/status',
      '/sales?game=poe1&league=Mercenaries&limit=500',
      '/sales?game=poe1&league=Mercenaries&limit=500&before=c1',
    ]);
    expect(poe1.state).toMatchObject({ kind: 'ready', off: ['sales-watch'] });
    const on = await ran({
      game: 'poe1',
      status: statusOf({ ...leagues, workers: ['sales-watch-poe1'] }),
    });
    expect(on.state).toMatchObject({ kind: 'ready', off: [] });

    const none = statusOf({ poe1League: '', poe2League: 'Standard' });
    expect((await ran({ game: 'poe1', status: none })).state).toEqual({ kind: 'no-league' });
    const absent = statusOf({ poe2League: 'Standard' });
    expect((await ran({ game: 'poe1', status: absent })).state).toEqual({ kind: 'no-league' });
    const bad = statusOf({ poe1League: '..', poe2League: 'Standard' });
    expect((await ran({ game: 'poe1', status: bad })).state).toMatchObject({
      kind: 'error',
      text: 'the PoE1 league ".." is not a league name',
    });

    const poe2 = await ran({
      game: 'poe2',
      status: statusOf({ ...leagues, workers: ['sales-watch-poe1'] }),
    });
    expect(poe2.paths).toEqual([
      '/status',
      '/sales?game=poe2&league=Standard&limit=500',
      '/sales?game=poe2&league=Standard&limit=500&before=c1',
    ]);
    expect(poe2.state).toMatchObject({ kind: 'ready', off: ['sales-watch'] });
    const poe2On = await ran({
      game: 'poe2',
      status: statusOf({ ...leagues, workers: ['sales-watch-poe2'] }),
    });
    expect(poe2On.state).toMatchObject({ kind: 'ready', off: [] });

    expect(noLeagueText('poe1')).toBe(
      'no PoE1 league is set, pick it here: tray icon, Configure Exile Workbench...',
    );
    expect(noLeagueText('poe2')).toBe(
      'no PoE2 league is set, pick it here: tray icon, Configure Exile Workbench...',
    );
  });
});
