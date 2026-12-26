// @layer unit. S31 R4: a game switch on the mounted My market screen drops the held rows and the late PoE2 answers, and paints the PoE1 rows only.
// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeDaemon, ok, statusOf } from '../../hub-daemon.testing.ts';
import { HUB_DEPS } from '../../shell/deps.ts';
import MyMarketScreen from './MyMarketScreen.vue';

const NOW = 1_800_000_000_000;

const rowOf = (listingId: string): unknown => ({
  listingId,
  firstSeenMs: NOW - 3_600_000,
  ask: { amount: 5, currency: 'chaos', priceType: '~b/o' },
  band: null,
  status: null,
  checkTs: null,
  comparablesN: null,
  verdict: { action: 'overpriced', reason: 'over', target: null },
  nextCut: null,
  deferredUntil: null,
  priced: 'replay',
  sold: null,
});

const bodyOf = (path: string): unknown => {
  const [listingId, label] = path.includes('game=poe1')
    ? ['a1', 'PoE1 Boots']
    : ['a2', 'PoE2 Ring'];
  return path.startsWith('/my-market')
    ? { ok: true, league: 'Standard', rows: [rowOf(listingId)] }
    : {
        ok: true,
        league: 'Standard',
        items: [{ listingId, item: { label, sub: null, mods: [] } }],
      };
};

const settle = async (): Promise<void> => {
  await vi.advanceTimersByTimeAsync(0);
};

// The screen under PoE2 over a daemon that answers the data paths of `game` after `held`.
const mounted = async (game: 'poe1' | 'poe2', held: Promise<undefined>) => {
  const { deps } = fakeDaemon(async (path) => {
    if (path === '/status') {
      return ok(statusOf({ poe1League: 'Mercenaries', workers: ['shop-watch-poe1'] }));
    }
    if (path.includes(`game=${game}`)) {
      await held;
    }
    return ok(bodyOf(path));
  });
  const wrapper = mount(MyMarketScreen, {
    props: { game: 'poe2', query: {} },
    global: { provide: { [HUB_DEPS]: deps } },
    attachTo: document.body,
  });
  await settle();
  return wrapper;
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
});

describe('My market game switch', () => {
  it('a switch to poe1 drops the painted PoE2 rows at once and paints the PoE1 rows with the PoE1 badges', async () => {
    const held = Promise.withResolvers<undefined>();
    const wrapper = await mounted('poe1', held.promise);
    expect(wrapper.text()).toContain('PoE2 Ring');
    expect(wrapper.text()).toContain('Shop watch is off, so new listings are not read.');
    expect(wrapper.get('a[href^="#/run/jobs"]').text()).toBe('Turn them on in Jobs');
    await wrapper.setProps({ game: 'poe1' });
    expect(wrapper.text()).not.toContain('PoE2 Ring');
    await vi.advanceTimersByTimeAsync(300);
    expect(wrapper.text()).toContain('Loading');
    held.resolve(undefined);
    await settle();
    expect(wrapper.text()).toContain('PoE1 Boots');
    expect(wrapper.text()).not.toContain('Shop watch is off');
    expect(wrapper.text()).toContain('Market watch is off');
    wrapper.unmount();
  });

  it('a late PoE2 answer after the switch never paints', async () => {
    const late = Promise.withResolvers<undefined>();
    const wrapper = await mounted('poe2', late.promise);
    await wrapper.setProps({ game: 'poe1' });
    await settle();
    late.resolve(undefined);
    await settle();
    expect(wrapper.text()).toContain('PoE1 Boots');
    expect(wrapper.text()).not.toContain('PoE2 Ring');
    wrapper.unmount();
  });
});
