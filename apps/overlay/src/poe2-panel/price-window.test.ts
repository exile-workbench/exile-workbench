// @layer unit. S6 R38, AC34: hiding the price window of either game hangs up the running ask, a new press asks again, and an unrelated widget's hide changes nothing.
// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { computed, reactive } from 'vue';
import Poe1PricePanel from '../poe1-adapter/Poe1PricePanel.vue';
import EwPricePanel from './EwPricePanel.vue';

const RAW = 'Item Class: Rings\nRarity: Rare\nGale Loop\nRuby Ring\n--------\nItem Level: 80';

/** An ask that never answers: each price call's signal is kept. */
const pendingAsks = (): AbortSignal[] => {
  const signals: AbortSignal[] = [];
  vi.stubGlobal('fetch', async (path: string, init: { readonly signal?: AbortSignal }) => {
    if (path === '/ew/price' && init.signal !== undefined) {
      signals.push(init.signal);
    }
    return new Promise(() => undefined);
  });
  return signals;
};

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** EE2's and APT's window manager as the panel injects it, two widgets wanted. */
const windows = () => {
  const widgets = reactive([
    { wmType: 'other', wmWants: 'show' },
    { wmType: 'price-check', wmWants: 'show' },
  ]);
  const want = async (wmType: string, wmWants: 'show' | 'hide'): Promise<void> => {
    for (const widget of widgets) {
      if (widget.wmType === wmType) {
        widget.wmWants = wmWants;
      }
    }
    await vi.advanceTimersByTimeAsync(0);
  };
  return { want, global: { provide: { wm: { widgets: computed(() => widgets) } } } };
};

describe('price window', () => {
  it('poe2: hiding the window aborts the ask in flight and draws nothing, the next press asks once more', async () => {
    const signals = pendingAsks();
    const { want, global } = windows();
    const item = {
      rawText: RAW,
      isUnidentified: false,
      info: { namespace: 'ITEM', refName: 'Ruby Ring' },
    };
    const panel = mount(EwPricePanel, { props: { item }, global });
    await want('other', 'hide');
    expect(signals.map((signal) => signal.aborted)).toEqual([false]);

    await want('price-check', 'hide');
    expect(signals.map((signal) => signal.aborted)).toEqual([true]);
    expect(panel.find('.ew-price-panel').exists()).toBe(false);

    await panel.setProps({ item: { ...item } });
    await want('price-check', 'show');
    expect(signals.map((signal) => signal.aborted)).toEqual([true, false]);
    panel.unmount();
  });

  it('poe1: hiding the window aborts the ask in flight, the next press asks once more', async () => {
    const signals = pendingAsks();
    const { want, global } = windows();
    const panel = mount(Poe1PricePanel, { props: { item: { rawText: RAW } }, global });
    await want('price-check', 'hide');
    await want('price-check', 'show');

    expect(signals.map((signal) => signal.aborted)).toEqual([true, false]);
    panel.unmount();
  });
});
