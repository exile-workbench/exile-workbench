// @layer unit. S21 R2, R4, R21, AC3: a second, fake game adapter proves the seam game-agnostic: its requestOf body is
// sent as it is, refresh the only member the package adds, a fresh x-ew-ask per send, and every drawn unit its unitName's.
// @vitest-environment happy-dom
import { parseJson, type PriceRequest } from '@exile-workbench/contracts';
import { mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import PriceCheck from './PriceCheck.vue';
import type { DoorFetch, PanelItem, PriceGameAdapter } from './adapter.ts';
import { RING } from './ring-answer.testkit.ts';

// A cached ok answer (canRefresh).
const CACHED = JSON.stringify({
  ...RING,
  spend: { searches: 0, fetches: 0 },
  cached: true,
  ageMinutes: 5,
  shown: { ...RING.shown, band: { low: 40, high: 40 } },
});

/** Settles the door's promise chains and Vue's update, on microtasks only (no timer in a unit test). */
const flush = async (): Promise<void> => {
  for (let tick = 0; tick < 20; tick += 1) {
    await Promise.resolve();
  }
};

type Sent = { readonly body: unknown; readonly ask: string | undefined };

const bodyOf = (text: string | undefined): unknown => {
  const parsed = parseJson(text ?? 'null', z.unknown(), 'body');
  return parsed.ok ? parsed.value : null;
};

/** A main whose price never comes and whose daemon is gone; the cut ask ends as fetch ends one. */
const hung: DoorFetch = async (path, init) =>
  path === '/ew/price'
    ? new Promise((_resolve, reject) => {
        init.signal?.addEventListener('abort', () => {
          reject(new Error('aborted'));
        });
      })
    : Promise.resolve({ status: 502, text: async () => Promise.resolve('{"ok":false}') });

/** A fake game: its own body (a test value in every member) and its own unit words. */
const fakeGame = (answer?: DoorFetch) => {
  const sent: Sent[] = [];
  const fetch: DoorFetch = async (path, init) => {
    if (path === '/ew/price') {
      sent.push({ body: bodyOf(init.body), ask: init.headers?.['x-ew-ask'] });
    }
    return Promise.resolve({ status: 200, text: async () => Promise.resolve(CACHED) });
  };
  const requestOf = (item: PanelItem): PriceRequest => ({
    game: 'poe2',
    itemText: `fake game: ${item.itemText}`,
    unit: 'chaos',
    unidUnique: 'Fake Unique',
  });
  const adapter: PriceGameAdapter = {
    requestOf,
    unitName: (unit) => `fake-${unit}`,
    host: {
      fetch: answer ?? fetch,
      setClipboard: () => undefined,
      autoCopy: () => false,
      onProgress: () => () => undefined,
    },
  };
  return { adapter, requestOf, sent };
};

describe('price check adapter', () => {
  // The limit strip reads once a second while the ask runs: its interval runs on fake time.
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("the fake adapter's requestOf body is sent as it is, with refresh only on a refresh, x-ew-ask is 16 hex characters and new per send, and the drawn unit is unitName's", async () => {
    const game = fakeGame();
    const item: PanelItem = { itemText: 'Ring' };
    const check = mount(PriceCheck, { props: { adapter: game.adapter, item } });
    await flush();

    await check.get('.ew-refresh').trigger('click');
    await flush();

    expect(game.sent.map((s) => s.body)).toEqual([
      game.requestOf(item),
      { ...game.requestOf(item), refresh: true },
    ]);
    const asks = game.sent.map((s) => s.ask);
    expect(asks.every((ask) => /^[0-9a-f]{16}$/u.test(ask ?? ''))).toBe(true);
    expect(new Set(asks).size).toBe(2);
    expect(check.get('.ew-unit').text()).toBe('fake-exalted');
    expect(check.get('.ew-headline').text()).toBe('40');
    check.unmount();
  });

  it('S20 R27: a daemon that hangs ends as the fault, not as a card that waits for ever', async () => {
    const check = mount(PriceCheck, {
      props: { adapter: fakeGame(hung).adapter, item: { itemText: 'Ring' } },
    });
    await vi.advanceTimersByTimeAsync(10_000);
    const waiting = check.get('.ew-price-panel').classes();

    await vi.advanceTimersByTimeAsync(20_000);

    expect(waiting).toContain('ew-view-running');
    expect(check.get('.ew-price-panel').classes()).toContain('ew-view-fault');
    expect(check.text()).toContain('The price service does not answer');
    check.unmount();
  });
});
