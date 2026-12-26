// @layer unit. S48 manifest table, R1: plugin.json is strict, its name a LOCAL_ID, every path relative inside the plugin folder, its api an integer.
import { describe, expect, it } from 'vitest';
import { parsePluginManifest } from './manifest.ts';

const MANIFEST = {
  name: 'fixture-plugin',
  version: '1.2.3',
  api: 1,
  entry: 'dist/index.mjs',
  migrations: 'migrations',
  hub: {
    page: 'hub/page.js',
    assets: ['hub/page.css', 'hub/icon.svg'],
    title: 'Fixture',
    section: 'run',
  },
  overlay: {
    panel: 'overlay/panel.js',
    assets: ['overlay/panel.css'],
    title: 'Fixture',
    games: ['poe2'],
  },
  slots: [{ slot: 'market.meta', games: ['poe2'], page: 'hub/meta.js', assets: ['hub/meta.css'] }],
  description: 'A made-up plugin for the tests.',
} as const;

const parses = (manifest: unknown): boolean => parsePluginManifest(manifest).ok;

describe('the plugin manifest', () => {
  it('refuses an unknown key, a name not LOCAL_ID, an entry or asset leaving the folder, a non-integer api', () => {
    expect(parses(MANIFEST)).toBe(true);
    expect(parses({ name: 'acme', version: '0.0.1', api: 1, entry: 'index.mjs' })).toBe(true);

    expect(parses({ ...MANIFEST, extra: 1 })).toBe(false);
    expect(parses({ ...MANIFEST, hub: { ...MANIFEST.hub, extra: 1 } })).toBe(false);
    expect(parses({ ...MANIFEST, overlay: { ...MANIFEST.overlay, extra: 1 } })).toBe(false);

    for (const name of ['Fixture', '1plugin', 'a'.repeat(33), 'fixture_plugin', '', 'acme/x']) {
      expect(parses({ ...MANIFEST, name }), name).toBe(false);
    }

    for (const entry of [
      '../index.mjs',
      'dist/../../index.mjs',
      'C:\\plugins\\index.mjs',
      'C:index.mjs',
      '\\\\host\\share\\index.mjs',
      '/index.mjs',
      '\\index.mjs',
      'dist\\..\\..\\index.mjs',
      'index.js',
      'index.mjs:stream',
    ]) {
      expect(parses({ ...MANIFEST, entry }), entry).toBe(false);
    }
    expect(parses({ ...MANIFEST, migrations: '../data' })).toBe(false);
    expect(parses({ ...MANIFEST, hub: { ...MANIFEST.hub, page: '../page.js' } })).toBe(false);
    expect(parses({ ...MANIFEST, hub: { ...MANIFEST.hub, assets: ['..\\page.css'] } })).toBe(false);
    expect(parses({ ...MANIFEST, hub: { ...MANIFEST.hub, assets: ['page.exe'] } })).toBe(false);
    expect(
      parses({ ...MANIFEST, overlay: { ...MANIFEST.overlay, assets: ['C:/x/panel.css'] } }),
    ).toBe(false);
    expect(parses({ ...MANIFEST, hub: { ...MANIFEST.hub, assets: Array(33).fill('a.css') } })).toBe(
      false,
    );

    for (const api of [1.5, '1', 0, -1, null]) {
      expect(parses({ ...MANIFEST, api }), String(api)).toBe(false);
    }
    expect(parses({ ...MANIFEST, api: 2 })).toBe(true);

    for (const version of ['1.2', 'v1.2.3', '1.2.3-beta', '01.2.3', `1.2.${'3'.repeat(31)}`]) {
      expect(parses({ ...MANIFEST, version }), version).toBe(false);
    }
    expect(parses({ ...MANIFEST, hub: { ...MANIFEST.hub, section: 'other' } })).toBe(false);
    expect(parses({ ...MANIFEST, hub: { ...MANIFEST.hub, title: 'x'.repeat(41) } })).toBe(false);
    expect(parses({ ...MANIFEST, overlay: { ...MANIFEST.overlay, games: ['poe3'] } })).toBe(false);
    expect(parses({ ...MANIFEST, description: 'x'.repeat(201) })).toBe(false);
  });

  it('refuses a view of an unknown slot, a pair of slot and game named twice, no game, and a path that leaves the folder', () => {
    const view = { slot: 'market.meta', games: ['poe2'], page: 'meta.js', assets: [] } as const;
    const withSlots = (...slots: readonly object[]) =>
      parses({ name: 'demo', version: '0.0.1', api: 1, entry: 'index.mjs', slots });

    expect(withSlots(view)).toBe(true);
    expect(withSlots(view, { ...view, games: ['poe1'], page: 'other.js' })).toBe(true);

    expect(withSlots()).toBe(false);
    expect(withSlots({ ...view, slot: 'market.item' })).toBe(false);
    expect(withSlots(view, { ...view, games: ['poe1', 'poe2'] })).toBe(false);
    expect(withSlots({ ...view, games: ['poe2', 'poe2'] })).toBe(false);
    expect(withSlots({ ...view, games: [] })).toBe(false);
    expect(withSlots({ ...view, page: '../meta.js' })).toBe(false);
    expect(withSlots({ ...view, page: 'meta.mjs' })).toBe(false);
    expect(withSlots({ ...view, assets: ['..\\meta.css'] })).toBe(false);
    expect(withSlots({ ...view, extra: 1 })).toBe(false);
  });

  it('holds the Hub paths to the characters their served URL takes', () => {
    const hub = MANIFEST.hub;
    const [view] = MANIFEST.slots;
    const odd = ['my page', 'page#1', 'page?1', 'page%20', 's\u00edde'];
    for (const name of odd) {
      const page = `hub/${name}.js`;
      const assets = [`hub/${name}.css`];
      expect(parses({ ...MANIFEST, hub: { ...hub, page } }), page).toBe(false);
      expect(parses({ ...MANIFEST, hub: { ...hub, assets } }), name).toBe(false);
      expect(parses({ ...MANIFEST, slots: [{ ...view, page }] }), page).toBe(false);
      expect(parses({ ...MANIFEST, slots: [{ ...view, assets }] }), name).toBe(false);
    }
    expect(parses({ ...MANIFEST, hub: { ...hub, page: 'hub\\my-page_2.min.js' } })).toBe(true);
  });
});
