// @layer unit. S48 R33, D-S48-18 / AC28: who fills a slot of a built-in Hub screen: the first ready plugin by name whose files were served, the others told who took it.
import type { PluginManifest, PluginState } from '@exile-workbench/contracts/plugins';
import { describe, expect, it } from 'vitest';
import { slotRowsOf } from './plugin-slots.ts';

type Games = NonNullable<PluginManifest['slots']>[number]['games'];

const pluginOf = (name: string, games: Games | null, state: PluginState = 'ready') => {
  const held = { state };
  const manifest: PluginManifest = {
    ...{ name, version: '1.0.0', api: 1, entry: 'index.mjs' },
    ...(games === null
      ? {}
      : { slots: [{ slot: 'market.meta', games, page: 'meta.js', assets: [] }] }),
  };
  return { name, found: { manifest }, row: { state: () => held.state }, held };
};

const served = (name: string, file: string): string => `/hub/plugins/${name}/0123456789ab/${file}`;
const META = { slot: 'market.meta', game: 'poe2' } as const;

describe('slotRowsOf', () => {
  it('gives the slot to the first by name, names it in the second, and to the second once the first is off', () => {
    const first = pluginOf('demo-a', ['poe2']);
    const second = pluginOf('demo-b', ['poe1', 'poe2']);
    const entries = [first, second] as const;

    expect(slotRowsOf(first, entries, served)).toEqual([
      { ...META, page: served('demo-a', 'meta.js'), takenBy: null },
    ]);
    expect(slotRowsOf(second, entries, served)).toEqual([
      { ...META, game: 'poe1', page: served('demo-b', 'meta.js'), takenBy: null },
      { ...META, page: served('demo-b', 'meta.js'), takenBy: 'demo-a' },
    ]);

    first.held.state = 'off';
    expect(slotRowsOf(second, entries, served)?.map((row) => row.takenBy)).toEqual([null, null]);
    // A plugin that is off contends for nothing, so nobody took it from it.
    expect(slotRowsOf(first, entries, served)?.map((row) => row.takenBy)).toEqual([null]);
  });

  it('leaves the slot to the next one when the files of the first were refused, and gives no rows without slots', () => {
    const entries = [pluginOf('demo-a', ['poe2']), pluginOf('demo-b', ['poe2'])] as const;
    const refused = (name: string, file: string) => (name === 'demo-a' ? null : served(name, file));

    expect(slotRowsOf(entries[0], entries, refused)).toEqual([
      { ...META, page: null, takenBy: null },
    ]);
    expect(slotRowsOf(entries[1], entries, refused)).toMatchObject([{ takenBy: null }]);
    expect(slotRowsOf(pluginOf('demo-c', null), entries, served)).toBeUndefined();
    expect(
      slotRowsOf({ ...pluginOf('demo-d', null), found: { manifest: null } }, entries, served),
    ).toBeUndefined();
  });
});
