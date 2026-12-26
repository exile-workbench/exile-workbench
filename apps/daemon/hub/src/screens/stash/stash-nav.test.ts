// @layer unit. S31 AC8, R8: the nav over the two Wealth screens' rows; s31-screens.module.test.ts proves the registry still holds them poe1 only.
import { describe, expect, it } from 'vitest';
import { navOf, type RegisteredScreen } from '../../shell/nav.ts';

const wealth = (id: string, title: string): RegisteredScreen => ({
  id,
  section: 'wealth',
  title,
  games: ['poe1'],
  noData: {},
  module: 'stash',
});

describe('Stash and Snapshots nav', () => {
  it('under poe2 navOf hides stash and snapshots and under poe1 it shows both in section wealth', () => {
    const screens = [wealth('stash', 'Stash'), wealth('snapshots', 'Snapshots')];
    const order = ['stash', 'snapshots'];
    expect(navOf(screens, order, 'poe2')).toEqual([]);
    expect(navOf(screens, order, 'poe1')).toEqual([{ section: 'wealth', items: screens }]);
  });
});
