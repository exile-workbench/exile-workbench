// @layer unit. S16 R41 (review W3): after a done Switch the price check asks once more for the same item, in the new
// league, so no refusal of the old league stays under the green "switched" line. A refused Switch asks nothing.
// @vitest-environment happy-dom
import type { LeagueWatch, PriceRequest } from '@exile-workbench/contracts';
import { mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import PriceCheck from './PriceCheck.vue';
import type { DoorFetch, PanelItem, PriceGameAdapter } from './adapter.ts';

const OLD = 'Forbidden Rites';
const NEW = 'Conquerors of Wraeclast';

const watchOf = (configured: string): LeagueWatch => ({
  configured,
  list: 'known',
  listed: configured === NEW,
  offered: configured === NEW ? null : NEW,
  dismissed: false,
  readAtMs: 1,
  unknownSinceMs: null,
  error: null,
});

const statusBody = (configured: string): string =>
  JSON.stringify({
    ok: true,
    version: '0.1.0',
    revision: 'r',
    protocol: 1,
    uptimeMs: 1,
    ready: true,
    config: { port: 17860, poe2League: configured, accountName: '' },
    session: true,
    store: null,
    modules: [],
    workers: [],
    ninja: null,
    liquidity: null,
    budget: null,
    paused: null,
    game: { running: null, reportedAtMs: null },
    contracts: { violations: {} },
    leagues: { poe1: { ...watchOf(''), listed: null, offered: null }, poe2: watchOf(configured) },
  });

const REFUSED = JSON.stringify({
  ok: false,
  error: `the trade site no longer lists the PoE2 league ${OLD}: switch the league in the notice or in Configure`,
  reason: 'no-league',
});

// The ok answer of packages/contracts/fixtures/price/page-price-item-poe2.json's ring in the new league, written out
// (happy-dom replaces URL, so readFixture cannot run here).
const OK_ANSWER = JSON.stringify({
  ok: true,
  league: NEW,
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
});

const flush = async (): Promise<void> => {
  for (let tick = 0; tick < 30; tick += 1) {
    await Promise.resolve();
  }
};

const rigOf = (switchStatus: number, okAnswer: string | null = null) => {
  const state = { configured: OLD, prices: 0, copies: new Array<string>() };
  const fetch: DoorFetch = async (path) => {
    if (path === '/ew/price') {
      state.prices += 1;
      if (okAnswer !== null && state.configured === NEW) {
        return Promise.resolve({ status: 200, text: async () => Promise.resolve(okAnswer) });
      }
      return Promise.resolve({ status: 503, text: async () => Promise.resolve(REFUSED) });
    }
    if (path === '/ew/league') {
      if (switchStatus === 200) {
        state.configured = NEW;
      }
      return Promise.resolve({ status: switchStatus, text: async () => Promise.resolve('{}') });
    }
    return Promise.resolve({
      status: 200,
      text: async () => Promise.resolve(statusBody(state.configured)),
    });
  };
  const adapter: PriceGameAdapter = {
    requestOf: (item: PanelItem): PriceRequest => ({
      game: 'poe2',
      itemText: item.itemText,
      unit: 'chaos',
    }),
    unitName: (unit) => unit,
    host: {
      fetch,
      setClipboard: (text) => {
        state.copies.push(text);
      },
      autoCopy: () => true,
      onProgress: () => () => undefined,
    },
  };
  return { state, adapter };
};

describe('re-ask after a league switch', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('a done Switch asks the same item once more and tells the overlay window; a refused one does neither', async () => {
    // Review (b): the window's header re-reads the league on this event (ee2/0010, apt/0013).
    const heard = vi.fn<() => void>();
    window.addEventListener('ew-league-switched', heard);
    const done = rigOf(200);
    const check = mount(PriceCheck, {
      props: { adapter: done.adapter, item: { itemText: 'Ring' } },
    });
    await flush();
    expect(done.state.prices).toBe(1);
    // The notice draws above the block: its Switch is the first button, naming the league (W4).
    expect(check.get('button').text()).toBe(`Switch to ${NEW}`);
    await check.get('button').trigger('click');
    await flush();
    expect(check.text()).toContain(`PoE2 switched to ${NEW}`);
    expect(done.state.prices).toBe(2);
    expect(heard).toHaveBeenCalledTimes(1);
    check.unmount();

    const refused = rigOf(409);
    const other = mount(PriceCheck, {
      props: { adapter: refused.adapter, item: { itemText: 'Ring' } },
    });
    await flush();
    await other.get('button').trigger('click');
    await flush();
    expect(refused.state.prices).toBe(1);
    expect(heard).toHaveBeenCalledTimes(1);
    other.unmount();
    window.removeEventListener('ew-league-switched', heard);
  });
  // Review (a): the re-ask is the panel's own, not the user's press: auto-copy (S6 R31) writes nothing for it.
  it('the re-ask after a done Switch shows the new price but never writes the clipboard', async () => {
    const done = rigOf(200, OK_ANSWER);
    const check = mount(PriceCheck, {
      props: { adapter: done.adapter, item: { itemText: 'Ring' } },
    });
    await flush();
    await check.get('button').trigger('click');
    await flush();
    expect(done.state.prices).toBe(2);
    expect(check.text()).toContain('40 exalted');
    expect(done.state.copies).toEqual([]);
    check.unmount();
  });
});
