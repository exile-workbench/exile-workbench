// @layer unit. S15c R18, AC23: Item, Dust and Meta paint their not-built note and read nothing.
// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Component } from 'vue';
import { HUB_DEPS, type HubDeps } from '../shell/deps.ts';
import DustScreen from './dust/DustScreen.vue';
import ItemScreen from './item/ItemScreen.vue';
import MetaScreen from './meta/MetaScreen.vue';

const countingDeps = (): HubDeps & { readonly calls: () => number } => {
  let calls = 0;
  return {
    read: async () => {
      calls += 1;
      return Promise.resolve({ kind: 'down', cause: 'not used' });
    },
    fetch: async () => {
      calls += 1;
      return Promise.resolve({ kind: 'down', cause: 'not used' });
    },
    on: () => () => undefined,
    onResync: () => () => undefined,
    calls: () => calls,
  };
};

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('market screens with no page yet', () => {
  it('Item, Dust and Meta mounted directly each render one p with their is not built yet note and the HUB_DEPS fake counts zero read and fetch calls', () => {
    const screens: readonly (readonly [string, Component])[] = [
      ['Item', ItemScreen],
      ['Dust', DustScreen],
      ['Meta', MetaScreen],
    ];
    for (const [title, screen] of screens) {
      const deps = countingDeps();
      const wrapper = mount(screen, {
        props: { game: 'poe1', query: {} },
        global: { provide: { [HUB_DEPS]: deps } },
      });
      const paragraphs = wrapper.findAll('p');
      expect(
        paragraphs.map((p) => p.text()),
        title,
      ).toEqual([`${title} is not built yet`]);
      expect(wrapper.html(), title).toBe(`<p>${title} is not built yet</p>`);
      expect(deps.calls(), title).toBe(0);
      wrapper.unmount();
    }
  });
});
