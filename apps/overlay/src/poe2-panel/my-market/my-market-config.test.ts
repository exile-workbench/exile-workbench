// @layer unit. S20 R29, AC21: a stored PoE2 config gains one closed My Market widget, listed in EE2's menu, and one the user moved or deleted stays as they left it on every later load. AC25: PoE1's upgrade adds none.
import { describe, expect, it } from 'vitest';
import { poe1Quick } from '../../poe1-adapter/quick-config.ts';
import {
  initAdded,
  markMyMarketKnown,
  MY_MARKET_TYPE,
  upgradeMyMarket,
  type MyMarketConfig,
} from './my-market-config.ts';

type Stored = { widgets: Record<string, unknown>[] };

const stored = (): Stored => ({
  widgets: [
    { wmId: 1, wmType: 'menu' },
    { wmId: 7, wmType: 'price-check' },
  ],
});

const mine = (config: Stored) => config.widgets.filter((w) => w['wmType'] === MY_MARKET_TYPE);

describe('my market config', () => {
  it('a stored config gains the widget once, closed, with a fresh id and its name in the menu', () => {
    const config = stored();
    upgradeMyMarket(config);
    upgradeMyMarket(config);

    expect(mine(config)).toEqual([
      {
        wmId: 8,
        wmType: 'ew-my-market',
        wmTitle: 'My Market',
        wmWants: 'hide',
        wmZorder: null,
        wmFlags: ['invisible-on-blur'],
        anchor: { pos: 'tc', x: 50, y: 12 },
      },
    ]);
  });

  it('a widget he moved and left open is untouched by the next load', () => {
    const config = stored();
    upgradeMyMarket(config);
    Object.assign(mine(config)[0] ?? {}, { wmWants: 'show', anchor: { pos: 'br', x: 90, y: 80 } });
    const left = structuredClone(config);
    upgradeMyMarket(config);

    expect(config).toEqual(left);
  });

  it('a widget he deleted stays deleted on the next load, one from a new config included', () => {
    const upgraded = stored();
    upgradeMyMarket(upgraded);
    upgraded.widgets = upgraded.widgets.filter((w) => w['wmType'] !== MY_MARKET_TYPE);
    upgradeMyMarket(upgraded);
    expect(mine(upgraded)).toEqual([]);

    // EE2 builds a new config with no upgrade step: the mounted widget leaves the mark.
    const first = stored();
    markMyMarketKnown(first.widgets);
    upgradeMyMarket(first);
    expect(mine(first)).toEqual([]);
  });

  it("a widget made by the menu's Add gets its name and place, any other is left alone", () => {
    const added = {
      wmId: 9,
      wmType: MY_MARKET_TYPE,
      wmTitle: '',
      wmWants: 'hide',
      wmZorder: null,
      wmFlags: ['uninitialized'],
      anchor: { pos: 'tl', x: 0, y: 0 },
    } satisfies MyMarketConfig;
    expect(initAdded(added)).toBe(true);
    expect(added).toMatchObject({ wmTitle: 'My Market', wmFlags: ['invisible-on-blur'] });
    expect(initAdded(added)).toBe(false);
  });

  it("PoE1's upgrade of a stored config adds no My Market widget", () => {
    const config = stored();
    poe1Quick.upgrade(config);
    expect(mine(config)).toEqual([]);
  });
});
