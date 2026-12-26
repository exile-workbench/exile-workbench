// @layer unit. S14 AC10, R8: the run's screen list: a valid screen is listed with its module, a bad, duplicate or late one throws.
import type { HubScreen } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { createScreenRegistry } from './screens-registry.ts';

const aScreen = (): HubScreen => ({
  id: 'my-market',
  section: 'sell',
  title: 'My market',
  games: ['poe2'],
  noData: {},
});

describe('screen registry', () => {
  it('lists a valid screen with its module and throws on a bad id, empty or repeated games, a noData game outside games, a duplicate id and a call after close', () => {
    const registry = createScreenRegistry();
    const sell = registry.contextFor('sell');
    sell.screen(aScreen());
    registry.contextFor('logs').screen({ ...aScreen(), id: 'logs', section: 'run' });

    expect(registry.screens()).toEqual([
      { ...aScreen(), module: 'sell' },
      { ...aScreen(), id: 'logs', section: 'run', module: 'logs' },
    ]);
    expect(sell.screens()).toEqual(registry.screens());

    expect(() => {
      sell.screen({ ...aScreen(), id: 'My Market' });
    }).toThrow(/my-market|id/u);
    expect(() => {
      sell.screen({ ...aScreen(), id: 'empty', games: [] });
    }).toThrow();
    expect(() => {
      sell.screen({ ...aScreen(), id: 'twice', games: ['poe2', 'poe2'] });
    }).toThrow();
    expect(() => {
      sell.screen({ ...aScreen(), id: 'nodata', noData: { poe1: 'M3' } });
    }).toThrow();
    expect(() => {
      sell.screen(aScreen());
    }).toThrow(/my-market.*already registered/u);
    expect(registry.screens()).toHaveLength(2);

    registry.close();
    expect(() => {
      sell.screen({ ...aScreen(), id: 'late' });
    }).toThrow(/after the register loop/u);
    expect(registry.screens()).toHaveLength(2);
  });
});
