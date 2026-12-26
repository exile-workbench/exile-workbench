// @layer unit. S48 R31 to R33: which plugin's view stands in for a built-in screen.
import type { PluginRow } from '@exile-workbench/contracts/plugins';
import { describe, expect, it } from 'vitest';
import { fillOf } from './plugin-rows.ts';

const PAGE = '/hub/plugins/demo/0123456789ab/meta.js';
const META = { section: 'market', id: 'meta' } as const;
const ITEM = { section: 'market', id: 'item' } as const;
const rowOf = (over: Partial<PluginRow>): PluginRow => ({
  ...{ name: 'demo', version: '1.0.0', api: 1, state: 'ready', error: null, notice: null },
  ...{ hub: null, overlay: null, dataDir: 'C:\\data\\plugin-data\\demo', writes: 0 },
  slots: [{ slot: 'market.meta', game: 'poe2', page: PAGE, takenBy: null }],
  ...over,
});

describe('fillOf', () => {
  it('names the ready plugin that holds the slot for the game', () => {
    expect(fillOf([rowOf({})], META, 'poe2')).toEqual({
      ...{ name: 'demo', page: PAGE, slot: 'market.meta' },
    });
  });

  it.each([
    { why: 'the other game', rows: [rowOf({})], screen: META, game: 'poe1' },
    { why: 'a plugin that is off', rows: [rowOf({ state: 'off' })], screen: META, game: 'poe2' },
    {
      why: 'a slot another plugin holds',
      rows: [rowOf({ slots: [{ slot: 'market.meta', game: 'poe2', page: PAGE, takenBy: 'b' }] })],
      screen: META,
      game: 'poe2',
    },
    {
      why: 'a screen with no slot',
      rows: [rowOf({})],
      screen: ITEM,
      game: 'poe2',
    },
  ] as const)('is null for $why', ({ rows, screen, game }) => {
    expect(fillOf(rows, screen, game)).toBeNull();
  });
});
