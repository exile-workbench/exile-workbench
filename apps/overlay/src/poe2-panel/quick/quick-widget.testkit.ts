// Test kit of the quick widget (S6 R32): the widget of either game mounted in a played host, every fetch answering a ring's price unless the test says otherwise. Test code only.
import { mount } from '@vue/test-utils';
import { vi } from 'vitest';
import { defineComponent, h, markRaw } from 'vue';
import Poe1QuickWidget from '../../poe1-adapter/Poe1QuickWidget.vue';
import QuickPriceWidget from './QuickPriceWidget.vue';
import type { ItemTextEvent, QuickHost, QuickWidgetConfig } from './quick-config.ts';

// One answer of packages/contracts/fixtures/price/page-price-item-poe2.json, written out (readFixture needs `URL`).
export const RING_EXALTED = {
  ok: true,
  league: 'Forbidden Rites',
  game: 'poe2',
  status: 'ok',
  price: { amount: 0.5607673104716857, currency: 'chaos' },
  divine: 0.05255551175929576,
  rates: { divine: 10.67, exalted: 0.014019182761792143 },
  ratesFrom: {
    source: 'archived',
    downloadedMs: 1791756000000,
    bodySha256: 'e36aedc27fe80e8dd151923d12b4422ad8a89b23d4938d9cf3e097f64f2c02e1',
    overviewId: 41,
  },
  basis: 'anchor',
  band: { low: 0.5607673104716857, high: 0.5607673104716857 },
  floor: null,
  comparables: 20,
  queryId: 'search-2',
  rung: 2,
  spend: { searches: 2, fetches: 3 },
  cached: false,
  ageMinutes: 0,
  form: 'itemText',
  warnings: [],
  shown: { unit: 'exalted', price: 40, band: { low: 40, high: 40 }, info: null },
} as const;

export const ITEM = 'Item Class: Rings\nRarity: Rare\nHate Loop\nSapphire Ring';

/** EE2's Widget.vue stand-in: draws its slot and shows the anchor it was given. */
const frameOf = () =>
  defineComponent({
    props: { config: { type: Object, required: true } },
    setup:
      (props, { slots }) =>
      () =>
        h(
          'div',
          { class: 'frame', 'data-anchor': JSON.stringify(Reflect.get(props.config, 'anchor')) },
          slots['default']?.(),
        ),
  });

export const AT = { x: 10, y: 10 } as const;

/** The price asks of a fetch double: S21 R29's limit strip also reads /ew/status while an ask runs. */
export const priceCalls = (fetch: {
  readonly mock: { readonly calls: readonly (readonly [string, ...unknown[]])[] };
}) => fetch.mock.calls.filter(([path]) => path === '/ew/price');
// The overlay 1000 px wide, the game's side panel 200 px (EE2's `wm.size`, `wm.poePanelWidth`).
const SCREEN = { width: 1000, panel: 200 } as const;

export const setup = (game: 'poe1' | 'poe2' = 'poe2') => {
  const listeners = new Set<(event: ItemTextEvent) => void>();
  const body = JSON.stringify(RING_EXALTED);
  const fetch = vi.fn<QuickHost['fetch']>(async () => {
    await Promise.resolve();
    return { status: 200, text: async () => Promise.resolve(body) };
  });
  const host: QuickHost = {
    onItemText: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    fetch,
    setClipboard: vi.fn<(text: string) => void>(),
    focusGame: vi.fn<() => void>(),
    settings: () => ({ unit: 'exalted', suggestAutoCopy: true }),
    frame: markRaw(frameOf()),
    onProgress: () => () => undefined,
  };
  const wm = {
    show: vi.fn<(id: number) => void>(),
    hide: vi.fn<(id: number) => void>(),
    size: { value: { width: SCREEN.width, height: 800 } },
    poePanelWidth: { value: SCREEN.panel },
  };
  const config: QuickWidgetConfig = {
    wmId: 3,
    wmType: 'price-suggest-quick',
    wmTitle: '',
    wmWants: 'show',
    wmZorder: 'exclusive',
    wmFlags: ['hide-on-blur', 'menu::skip'],
  };
  const mountWidget = () =>
    mount(game === 'poe1' ? Poe1QuickWidget : QuickPriceWidget, {
      props: { config, host },
      global: { provide: { wm } },
    });
  const wrapper = mountWidget();
  const emit = (event: ItemTextEvent): void => {
    for (const listener of listeners) {
      listener(event);
    }
  };
  return { host, fetch, wm, wrapper, emit, mountWidget, listeners };
};
