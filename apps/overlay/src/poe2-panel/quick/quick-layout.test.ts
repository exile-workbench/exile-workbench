// @layer unit. S20 R4, R15, AC5, AC9: the quick widget keeps EE2's surface and gains ew-ui, its name truncates in the
// muted ink, the close X is the kit's ghost icon button, and the widget with its PricePanel adds one panel sheet.
// @vitest-environment happy-dom
import { buttonVariants } from '@exile-workbench/ui/recipes';
import { mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defineComponent, h, markRaw } from 'vue';
import QuickPriceWidget from './QuickPriceWidget.vue';
import type { ItemTextEvent, QuickHost, QuickWidgetConfig } from './quick-config.ts';

// One answer of packages/contracts/fixtures/price/page-price-item-poe2.json, written out as quick-widget.test.ts does.
const RING_EXALTED = {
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

const ITEM = 'Item Class: Rings\nRarity: Rare\nHate Loop\nSapphire Ring';

/** EE2's Widget.vue stand-in: draws its slot. */
const Frame = defineComponent({
  props: { config: { type: Object, required: true } },
  setup:
    (_props, { slots }) =>
    () =>
      h('div', { class: 'frame' }, slots['default']?.()),
});

const setup = () => {
  const listeners = new Set<(event: ItemTextEvent) => void>();
  const body = JSON.stringify(RING_EXALTED);
  const host: QuickHost = {
    onItemText: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    fetch: vi.fn<QuickHost['fetch']>(async () => {
      await Promise.resolve();
      return { status: 200, text: async () => Promise.resolve(body) };
    }),
    setClipboard: vi.fn<(text: string) => void>(),
    focusGame: vi.fn<() => void>(),
    settings: () => ({ unit: 'exalted', suggestAutoCopy: false }),
    frame: markRaw(Frame),
    onProgress: () => () => undefined,
  };
  const wm = {
    show: vi.fn<(id: number) => void>(),
    hide: vi.fn<(id: number) => void>(),
    size: { value: { width: 1000, height: 800 } },
    poePanelWidth: { value: 200 },
  };
  const config: QuickWidgetConfig = {
    wmId: 3,
    wmType: 'price-suggest-quick',
    wmTitle: '',
    wmWants: 'show',
    wmZorder: 'exclusive',
    wmFlags: ['hide-on-blur', 'menu::skip'],
  };
  const wrapper = mount(QuickPriceWidget, { props: { config, host }, global: { provide: { wm } } });
  const press = async (): Promise<void> => {
    for (const listener of listeners) {
      listener({ target: 'price-suggest-quick', clipboard: ITEM, position: { x: 100, y: 300 } });
    }
    await vi.runAllTimersAsync();
  };
  return { wrapper, press };
};

// Fake time keeps the unit layer free of real timers (price-panel.test.ts:95-103).
beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

const words = (classes: string): string[] => classes.split(/\s+/u).filter((c) => c !== '');

describe('quick layout', () => {
  it('the widget keeps widget-default-style and gains ew-ui, the name truncates in the muted ink, and the close X is the ghost icon button titled close (Esc)', async () => {
    const { wrapper, press } = setup();
    await press();
    const box = wrapper.get('.ew-quick');
    expect(box.classes()).toEqual(expect.arrayContaining(['widget-default-style', 'ew-ui']));
    const name = box.get('.ew-quick-title .ew-quick-name');
    expect(name.text()).toBe('Hate Loop');
    expect(name.classes()).toEqual(expect.arrayContaining(['truncate', 'text-muted-foreground']));
    const close = box.get('.ew-quick-title .ew-quick-close');
    expect(close.element.tagName).toBe('BUTTON');
    expect(close.classes()).toEqual(
      expect.arrayContaining(words(buttonVariants({ variant: 'ghost', size: 'icon' }))),
    );
    expect(close.attributes('title')).toBe('close (Esc)');
    // ew-ui sits on the widget's box and PricePanel's root only.
    const root: unknown = wrapper.element;
    expect(root).toBeInstanceOf(Element);
    const marked = root instanceof Element ? [...root.querySelectorAll('.ew-ui')] : [];
    expect(
      marked.map((el) => [...el.classList].find((c) => c === 'ew-quick' || c === 'ew-price-panel')),
    ).toEqual(['ew-quick', 'ew-price-panel']);
    wrapper.unmount();
  });

  it('the widget and a PricePanel inside it leave one style[data-ew-panel]', async () => {
    for (const el of document.head.querySelectorAll('style[data-ew-panel]')) {
      el.remove();
    }
    const { wrapper, press } = setup();
    // The widget's own setup adds it, before any PricePanel is drawn.
    expect(wrapper.find('.ew-price-panel').exists()).toBe(false);
    expect(document.head.querySelectorAll('style[data-ew-panel]')).toHaveLength(1);
    await press();
    expect(wrapper.find('.ew-price-panel').exists()).toBe(true);
    expect(document.head.querySelectorAll('style[data-ew-panel]')).toHaveLength(1);
    wrapper.unmount();
  });
});

/** A ladder step of the answer (S21 R5): the compact block draws none. */
const STEP = {
  index: 1,
  kind: 'search',
  mods: null,
  total: 22,
  dropped: null,
  softened: null,
  factor: null,
  verdict: null,
} as const;

/** The quick widget over a host whose /ew/price answers `answer`, or never when null; its price signals are kept. */
const quickWith = (answer: object | null) => {
  const listeners = new Set<(event: ItemTextEvent) => void>();
  const signals: AbortSignal[] = [];
  const host: QuickHost = {
    onItemText: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    fetch: async (path, init) => {
      if (path === '/ew/price' && init.signal !== undefined) {
        signals.push(init.signal);
      }
      return path === '/ew/price' && answer === null
        ? new Promise(() => undefined)
        : Promise.resolve({
            status: 200,
            text: async () => Promise.resolve(JSON.stringify(answer)),
          });
    },
    setClipboard: () => undefined,
    focusGame: () => undefined,
    settings: () => ({ unit: 'exalted', suggestAutoCopy: false }),
    frame: markRaw(Frame),
    onProgress: () => () => undefined,
  };
  const hidden: number[] = [];
  const wm = {
    show: () => undefined,
    hide: (id: number) => {
      hidden.push(id);
    },
    size: { value: { width: 1000, height: 800 } },
    poePanelWidth: { value: 200 },
  };
  const config: QuickWidgetConfig = {
    wmId: 3,
    wmType: 'price-suggest-quick',
    wmTitle: '',
    wmWants: 'show',
    wmZorder: 'exclusive',
    wmFlags: ['hide-on-blur', 'menu::skip'],
  };
  const wrapper = mount(QuickPriceWidget, { props: { config, host }, global: { provide: { wm } } });
  const press = async (): Promise<void> => {
    for (const listener of listeners) {
      listener({ target: 'price-suggest-quick', clipboard: ITEM, position: { x: 100, y: 300 } });
    }
    await vi.advanceTimersByTimeAsync(0);
  };
  return { wrapper, press, signals, hidden, config };
};

describe('quick compact', () => {
  it("the widget holds the compact block with p-2 and no steps in S20's frame and title row, and Esc or wmWants hide aborts the ask in flight once", async () => {
    const answered = quickWith({ ...RING_EXALTED, steps: [STEP] });
    await answered.press();
    const box = answered.wrapper.get('.frame .ew-quick');
    const block = box.get('.ew-quick-title + .ew-price-panel');
    // The card sits on a child of the block's .ew-ui scope root (the panel sheet's @scope skips the root itself).
    expect(block.get('.ew-card').classes()).toContain('p-2');
    expect(block.get('.ew-headline').text()).toBe('40');
    expect(block.find('.ew-steps').exists()).toBe(false);
    answered.wrapper.unmount();

    const running = quickWith(null);
    await running.press();
    expect(running.signals.map((s) => s.aborted)).toEqual([false]);
    globalThis.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(running.hidden).toEqual([3]);
    // EE2's wm.hide sets wmWants: the hidden widget closes the door.
    await running.wrapper.setProps({ config: { ...running.config, wmWants: 'hide' } });
    expect(running.signals.map((s) => s.aborted)).toEqual([true]);
    expect(running.wrapper.find('.ew-price-panel').exists()).toBe(false);
    running.wrapper.unmount();
    expect(running.signals).toHaveLength(1);
  });
});
