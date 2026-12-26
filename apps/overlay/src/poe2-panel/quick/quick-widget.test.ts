// @layer module. S6 R32, AC31: the quick key with a copied item asks /ew/price once through the door, draws the headline,
// auto-copies by R31 and Esc closes the widget; an item text for another target asks nothing. S24 R6a: PoE1's widget
// stands, looks and closes as PoE2's, so that case runs over both.
// @vitest-environment happy-dom
import { flushPromises } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AT, ITEM, priceCalls, RING_EXALTED, setup } from './quick-widget.testkit.ts';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('quick widget', () => {
  it('unmounting the widget while its ask runs aborts that ask (S6 R23a)', async () => {
    const { fetch, wrapper, emit } = setup();
    const signals: AbortSignal[] = [];
    fetch.mockImplementation(async (_path, init) => {
      if (init.signal !== undefined) {
        signals.push(init.signal);
      }
      return new Promise(() => undefined);
    });

    emit({ target: 'price-suggest-quick', clipboard: ITEM, position: AT });
    await flushPromises();
    expect(signals.map((signal) => signal.aborted)).toEqual([false]);
    wrapper.unmount();

    expect(signals.map((signal) => signal.aborted)).toEqual([true]);
  });

  it('the quick key with a copied item asks /ew/price once and draws the headline and Esc closes it', async () => {
    const { host, fetch, wm, wrapper, emit } = setup();

    emit({ target: 'price-check', clipboard: ITEM, position: AT });
    await flushPromises();
    expect(fetch).not.toHaveBeenCalled();

    emit({ target: 'price-suggest-quick', clipboard: ITEM, position: AT });
    await flushPromises();

    expect(priceCalls(fetch)).toHaveLength(1);
    const [path, init] = fetch.mock.calls[0] ?? [];
    expect(path).toBe('/ew/price');
    expect(init?.body).toBe(JSON.stringify({ game: 'poe2', itemText: ITEM, unit: 'exalted' }));
    expect(init?.headers?.['x-ew-caller']).toBe('quick');
    expect(wm.show).toHaveBeenCalledWith(3);
    expect(wrapper.find('.ew-headline').text()).toBe('40');
    expect(host.setClipboard).toHaveBeenCalledWith('40 exalted');

    globalThis.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(wm.hide).toHaveBeenCalledWith(3);
    expect(host.focusGame).toHaveBeenCalledTimes(1);
    wrapper.unmount();
  });

  it.each([
    { game: 'poe1', screenX: 0 },
    { game: 'poe2', screenX: 0 },
    // The game on a monitor left of the main one.
    { game: 'poe1', screenX: -1000 },
    { game: 'poe2', screenX: -1000 },
  ] as const)(
    "the $game widget of a window at screen x $screenX opens beside the game's side panel on the cursor's other side, on the widget surface with a title row naming the item and the close X, and Esc closes it",
    async ({ game, screenX }) => {
      vi.stubGlobal('screenX', screenX);
      const { host, wm, wrapper, emit } = setup(game);
      const anchor = (): string | undefined => wrapper.get('.frame').attributes('data-anchor');

      // A press in the stash half: the widget's left edge on the stash panel's edge.
      emit({
        target: 'price-suggest-quick',
        clipboard: ITEM,
        position: { x: screenX + 100, y: 300 },
      });
      await flushPromises();
      expect(anchor()).toBe(JSON.stringify({ pos: 'cl', x: 20, y: 50 }));

      // A press in the inventory half: the right edge on the inventory panel's edge.
      emit({
        target: 'price-suggest-quick',
        clipboard: ITEM,
        position: { x: screenX + 900, y: 300 },
      });
      await flushPromises();
      expect(anchor()).toBe(JSON.stringify({ pos: 'cr', x: 80, y: 50 }));

      const box = wrapper.get('.ew-quick');
      expect(box.classes()).toContain('widget-default-style');
      const title = box.get('.ew-quick-title');
      expect(title.text()).toContain('Hate Loop');
      expect(title.find('.ew-quick-close').exists()).toBe(true);

      globalThis.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      expect(wm.hide).toHaveBeenCalledWith(3);
      expect(host.focusGame).toHaveBeenCalledTimes(1);
      wrapper.unmount();
    },
  );

  it("the title names an item the character cannot use by its name, not by the client's notice", async () => {
    const { wrapper, emit } = setup();
    const clipboard =
      'Item Class: Boots\nRarity: Rare\nYou cannot use this item. Its stats will be ignored\n--------\nDread Stride\nTwo-Toned Boots';
    emit({ target: 'price-suggest-quick', clipboard, position: AT });
    await flushPromises();
    expect(wrapper.get('.ew-quick-name').text()).toBe('Dread Stride');
    wrapper.unmount();
  });

  it('an unmount drops its item-text listener, so a remounted widget asks once per press', async () => {
    const { fetch, wrapper, emit, mountWidget, listeners } = setup();
    wrapper.unmount();
    expect(listeners.size).toBe(0);

    const again = mountWidget();
    emit({ target: 'price-suggest-quick', clipboard: ITEM, position: AT });
    await flushPromises();
    expect(priceCalls(fetch)).toHaveLength(1);
    again.unmount();
  });

  it('a second press on the same item asks again, and the cached answer it gets is not auto-copied (R31)', async () => {
    const { host, fetch, wrapper, emit } = setup();
    emit({ target: 'price-suggest-quick', clipboard: ITEM, position: AT });
    await flushPromises();
    const cached = JSON.stringify({
      ...RING_EXALTED,
      cached: true,
      ageMinutes: 3,
      spend: { searches: 0, fetches: 0 },
    });
    fetch.mockImplementationOnce(async () => {
      await Promise.resolve();
      return { status: 200, text: async () => Promise.resolve(cached) };
    });

    emit({ target: 'price-suggest-quick', clipboard: ITEM, position: AT });
    await flushPromises();
    expect(priceCalls(fetch)).toHaveLength(2);
    expect(host.setClipboard).toHaveBeenCalledTimes(1);
    expect(wrapper.find('.ew-headline').text()).toBe('40');
    wrapper.unmount();
  });

  it('a thin anchor (D-173) draws the identical listing and the similar items each in its own unit, and copies nothing', async () => {
    const { host, fetch, wrapper, emit } = setup();
    const reason = 'too few identical items: other players list 1 with every modifier of yours';
    const thin = JSON.stringify({
      ...RING_EXALTED,
      status: 'insufficient_data',
      price: null,
      divine: null,
      basis: null,
      band: null,
      warnings: [reason],
      shown: {
        unit: 'divine',
        price: null,
        band: null,
        info: { low: 3, high: 4, unit: 'exalted', reason, asks: [4.9] },
      },
    });
    fetch.mockImplementationOnce(async () => {
      await Promise.resolve();
      return { status: 200, text: async () => Promise.resolve(thin) };
    });

    emit({ target: 'price-suggest-quick', clipboard: ITEM, position: AT });
    await flushPromises();
    expect(wrapper.get('.ew-info-asks').text()).toBe('1 identical listing: 4.9 divine');
    expect(wrapper.get('.ew-info-similar').text()).toBe('similar items: 3 – 4 exalted');
    expect(wrapper.find('.ew-headline').exists()).toBe(false);
    expect(host.setClipboard).not.toHaveBeenCalled();
    wrapper.unmount();
  });
});
