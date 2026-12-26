// @layer unit. S31 AC4, R4: a game switch on the mounted Sales screen drops the held rows and every late answer of the old game; PoE1's totals in chaos, a null rate never a 0.
// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeDaemon, ok, statusOf, type FakeDaemon } from '../../hub-daemon.testing.ts';
import { HUB_DEPS } from '../../shell/deps.ts';
import SalesScreen from './SalesScreen.vue';

const NOW = 1_793_520_000_000;
type Sale = { readonly chaos: number | null; readonly divine: number | null };

const salesBody = (typeLine: string, sale: Sale = { chaos: 450, divine: 150 }): unknown => ({
  ok: true,
  league: 'Standard',
  rows: [
    {
      listingId: 'a1',
      soldAt: NOW - 3_600_000,
      price: { amount: 450, currency: 'chaos' },
      chaosValue: sale.chaos,
      rates: { divine: sale.divine, exalted: null },
      item: { typeLine },
      stamped: false,
      ask: null,
    },
  ],
  next: null,
});

const openAt = (hash: string): void => {
  window.location.hash = hash;
  window.dispatchEvent(new HashChangeEvent('hashchange'));
};

type Answer = () => Promise<unknown>;

// A daemon whose /sales answers by game; every path recorded.
const fakeDeps = (sales: { readonly poe1: Answer; readonly poe2: Answer }): FakeDaemon =>
  fakeDaemon(async (path) => {
    if (path === '/status') {
      return ok(statusOf({ poe1League: 'Mercenaries' }));
    }
    return ok(await (path.includes('game=poe1') ? sales.poe1() : sales.poe2()));
  });

const settle = async (): Promise<void> => {
  await vi.advanceTimersByTimeAsync(0);
};

const mounted = async (game: 'poe1' | 'poe2', deps: FakeDaemon['deps']) => {
  const wrapper = mount(SalesScreen, {
    props: { game, query: {} },
    global: { provide: { [HUB_DEPS]: deps } },
    attachTo: document.body,
  });
  await settle();
  return wrapper;
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  openAt('#/sell/sales');
});
afterEach(() => {
  vi.useRealTimers();
});

describe('Sales game switch', () => {
  it('a switch from poe2 to poe1 while the PoE2 answer is in flight never paints the late PoE2 rows and paints the PoE1 rows only', async () => {
    const late = Promise.withResolvers<unknown>();
    const { deps, paths } = fakeDeps({
      poe1: async () => Promise.resolve(salesBody('PoE1 Boots')),
      poe2: async () => late.promise,
    });
    const wrapper = await mounted('poe2', deps);
    await wrapper.setProps({ game: 'poe1' });
    await settle();
    expect(wrapper.text()).toContain('PoE1 Boots');

    late.resolve(salesBody('PoE2 Ring'));
    await settle();
    expect(wrapper.text()).toContain('PoE1 Boots');
    expect(wrapper.text()).not.toContain('PoE2 Ring');
    expect(paths.filter((p) => p.startsWith('/sales')).map((p) => p.slice(0, 16))).toEqual([
      '/sales?game=poe2',
      '/sales?game=poe1',
    ]);
    wrapper.unmount();
  });

  it('a switch while the PoE2 rows are painted drops them before the PoE1 answer, and the poll after it reads PoE1', async () => {
    const held = Promise.withResolvers<unknown>();
    const { deps, paths } = fakeDeps({
      poe1: async () => held.promise,
      poe2: async () => Promise.resolve(salesBody('PoE2 Ring')),
    });
    const wrapper = await mounted('poe2', deps);
    expect(wrapper.text()).toContain('PoE2 Ring');

    await wrapper.setProps({ game: 'poe1' });
    expect(wrapper.text()).not.toContain('PoE2 Ring');
    await vi.advanceTimersByTimeAsync(300);
    expect(wrapper.text()).toContain('Loading');
    held.resolve(salesBody('PoE1 Boots'));
    await settle();
    expect(wrapper.text()).toContain('PoE1 Boots');
    paths.length = 0;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(paths).toEqual(['/sales?game=poe1&league=Mercenaries&limit=500']);
    wrapper.unmount();
  });

  it('with All picked a fourth All cell totals the held sales, and it leaves again with 30 d', async () => {
    // The All read stays in flight until released: the 30 d rows held meanwhile never show as All.
    const allRead = Promise.withResolvers<unknown>();
    let reads = 0;
    const { deps } = fakeDeps({
      poe1: async () => {
        reads += 1;
        return reads === 1 ? Promise.resolve(salesBody('PoE1 Boots')) : allRead.promise;
      },
      poe2: async () => Promise.resolve(salesBody('PoE2 Ring')),
    });
    const wrapper = await mounted('poe1', deps);
    const cells = () =>
      wrapper
        .findAll('[role="group"]')
        .map((g) => g.attributes('aria-label'))
        .filter((label) => label !== 'window');
    const pick = (label: string) => wrapper.findAll('button').find((b) => b.text() === label);
    expect(cells()).toEqual(['24 h', '7 d', '30 d']);
    await pick('All')?.trigger('click');
    await settle();
    expect(cells()).toEqual(['24 h', '7 d', '30 d']);
    allRead.resolve(salesBody('PoE1 Boots'));
    await settle();
    expect(cells()).toEqual(['24 h', '7 d', '30 d', 'All']);
    expect(wrapper.find('[aria-label="All"]').text()).toContain('1 sale');
    expect(wrapper.find('[aria-label="All"]').text()).toContain('450 chaos');
    await pick('30 d')?.trigger('click');
    await settle();
    expect(cells()).toEqual(['24 h', '7 d', '30 d']);
    wrapper.unmount();
  });

  it('while the All read runs the empty ledger still speaks of the window it shows', async () => {
    const none = { ok: true, league: 'Mercenaries', rows: [], next: null };
    const all = Promise.withResolvers<unknown>();
    let reads = 0;
    const { deps } = fakeDeps({
      poe1: async () => {
        reads += 1;
        return reads === 1 ? Promise.resolve(none) : all.promise;
      },
      poe2: async () => Promise.resolve(none),
    });
    const wrapper = await mounted('poe1', deps);
    await wrapper
      .findAll('button')
      .find((b) => b.text() === 'All')
      ?.trigger('click');
    await settle();
    expect(wrapper.text()).not.toContain('no sales yet');
    all.resolve(none);
    await settle();
    expect(wrapper.text()).toContain('no sales yet');
    wrapper.unmount();
  });

  it('the picked window stays picked over a switch', async () => {
    const none = { ok: true, league: 'Mercenaries', rows: [], next: null };
    const { deps } = fakeDeps({
      poe1: async () => Promise.resolve(none),
      poe2: async () => Promise.resolve(none),
    });
    const wrapper = await mounted('poe2', deps);
    const week = () => wrapper.findAll('button').find((b) => b.text() === '7 d');
    await week()?.trigger('click');
    await wrapper.setProps({ game: 'poe1' });
    await settle();
    expect(week()?.attributes('aria-pressed')).toBe('true');
    wrapper.unmount();
  });

  it('with no sale the screen says so once, with no totals, and the window stays in the address and comes back with it', async () => {
    const none = { ok: true, league: 'Mercenaries', rows: [], next: null };
    const sales = {
      poe1: async () => Promise.resolve(none),
      poe2: async () => Promise.resolve(none),
    };
    const wrapper = await mounted('poe1', fakeDeps(sales).deps);
    expect(wrapper.text()).toContain('no sales in the last 30 days');
    expect(wrapper.text().match(/sales in|0 sales|0 divine/gu)).toEqual(['sales in']);
    const ledger = wrapper.findAll('section').find((s) => s.text().includes('Ledger'));
    expect(ledger?.find('[aria-label="window"]').exists()).toBe(true);
    await wrapper
      .findAll('button')
      .find((b) => b.text() === 'All')
      ?.trigger('click');
    wrapper.unmount();
    expect(window.location.hash).toContain('window=All');

    const again = await mounted('poe1', fakeDeps(sales).deps);
    expect(again.text()).toContain('no sales yet');
    again.unmount();
  });

  it('a failed read shows once, and Retry reads again', async () => {
    let up = false;
    const { deps } = fakeDaemon((path) => {
      if (path === '/status') {
        return up ? ok(statusOf({ poe1League: 'Mercenaries' })) : { kind: 'down', cause: 'off' };
      }
      return ok(salesBody('PoE1 Boots'));
    });
    const wrapper = await mounted('poe1', deps);
    expect(wrapper.findAll('[role="alert"]')).toHaveLength(1);
    expect(wrapper.get('[role="alert"]').text()).toContain('The daemon does not answer');
    expect(wrapper.text()).not.toContain('no sales');
    up = true;
    await wrapper
      .findAll('button')
      .find((b) => b.text() === 'Retry')
      ?.trigger('click');
    await settle();
    expect(wrapper.find('[role="alert"]').exists()).toBe(false);
    expect(wrapper.text()).toContain('PoE1 Boots');
    wrapper.unmount();
  });

  it('a PoE1 item cell carries its whole name as its title', async () => {
    const titled = fakeDaemon((path) =>
      ok(path === '/status' ? statusOf({ poe1League: 'Mercenaries' }) : salesBody('Leather Belt')),
    );
    const row = mount(SalesScreen, {
      props: { game: 'poe1', query: {} },
      global: { provide: { [HUB_DEPS]: titled.deps } },
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(row.find('[title="Leather Belt"]').exists()).toBe(true);
    row.unmount();
  });

  it('PoE1 totals read divine and chaos, a sale with no divine rate reads no divine rate, and a window of unpriced sales reads no amount', async () => {
    const cell = async (sale: Sale): Promise<string> => {
      const { deps } = fakeDeps({
        poe1: async () => Promise.resolve(salesBody('PoE1 Boots', sale)),
        poe2: async () => Promise.reject(new Error('not asked')),
      });
      const wrapper = await mounted('poe1', deps);
      const text = wrapper.get('[role="group"][aria-label="24 h"]').text();
      wrapper.unmount();
      return text;
    };
    const priced = await cell({ chaos: 450, divine: 150 });
    expect(priced).toContain('3 divine');
    expect(priced).toContain('450 chaos');
    expect(priced).not.toContain('exalted');
    const large = await cell({ chaos: 17_332.9, divine: 349.9 });
    expect(large).toContain('17,333 chaos');
    expect(large).toContain('49.5 divine');

    const noRate = await cell({ chaos: 450, divine: null });
    expect(noRate).toContain('450 chaos');
    expect(noRate).toContain('no divine rate');
    const unpriced = await cell({ chaos: null, divine: null });
    expect(unpriced).toContain('1 not in the total: no exchange rate was stored');
    expect(unpriced).not.toMatch(/divine|chaos/u);
  });
});
