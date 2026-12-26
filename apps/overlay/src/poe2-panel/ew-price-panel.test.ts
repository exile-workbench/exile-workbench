// @layer unit. S6 R3, R29, S21 R3: the ew-price-panel wrapper asks /ew/price once per item, unit or unique pick, with EE2's resolved unique, and the package's PriceCheck draws the answer.
// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { reactive } from 'vue';
import EwPricePanel from './EwPricePanel.vue';
import { PricePanel } from './index.ts';
import { mainBusClipboard, setPanelHost } from './quick/quick-config.ts';

const RING_TEXT = 'Item Class: Rings\nRarity: Rare\nGale Loop\nRuby Ring';
const UNID_TEXT = 'Item Class: Rings\nRarity: Unique\nGold Ring\nUnidentified';

// The ok answer of packages/contracts/fixtures/price/page-price-item-poe2.json's ring, written out (happy-dom replaces URL).
const OK_ANSWER = {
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

const CANDIDATES_ANSWER = {
  ...OK_ANSWER,
  status: 'no-market',
  price: null,
  divine: null,
  basis: null,
  band: null,
  comparables: 0,
  queryId: null,
  rung: null,
  warnings: ['No market: nothing comparable is listed right now.'],
  shown: { unit: 'exalted', price: null, band: null, info: null },
  uniqueCandidates: ['Ventor', 'Andvarius'],
} as const;

type Init = { readonly method: string; readonly body?: string };

/** Every price call the panel made: `<path> <body>`, the body as the door sent it (S21 R29's limit reads left out). */
const stubFetch = (answer: object) => {
  const calls: string[] = [];
  const fetch = vi.fn(async (path: string, init: Init) => {
    record(calls, path, init.body);
    return Promise.resolve({
      status: 200,
      text: async () => Promise.resolve(JSON.stringify(answer)),
    });
  });
  vi.stubGlobal('fetch', fetch);
  return calls;
};

/** S21 R29: the block reads /ew/status for its limit strip while an ask runs; the tests count the price asks. */
const record = (calls: string[], path: string, body: string | undefined): void => {
  if (path === '/ew/price') {
    calls.push(`${path} ${body ?? ''}`);
  }
};

const priceCall = (body: object): string => `/ew/price ${JSON.stringify(body)}`;

const rare = {
  rawText: RING_TEXT,
  isUnidentified: false,
  info: { namespace: 'ITEM', refName: 'Ruby Ring' },
} as const;

/** The host 0003 registers, over a reactive stand-in for EE2's price-check config; `sent` records main-bus events. */
const fakeHost = ({
  unit,
  suggestAutoCopy,
}: {
  unit: 'exalted' | 'chaos';
  suggestAutoCopy: boolean;
}) => {
  const config = reactive({ coreCurrency: unit, suggestAutoCopy });
  const sent: unknown[] = [];
  setPanelHost({
    setClipboard: mainBusClipboard((event) => {
      sent.push(event);
    }),
    settings: () => ({ unit: config.coreCurrency, suggestAutoCopy: config.suggestAutoCopy }),
    onProgress: () => () => undefined,
  });
  return { config, sent };
};

// Vue's dev build arms a devtools timer on its first createApp: fake time keeps the unit layer free of real timers.
beforeEach(() => {
  vi.useFakeTimers();
  fakeHost({ unit: 'exalted', suggestAutoCopy: false });
});

afterEach(() => {
  setPanelHost(null);
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('ew-price-panel', () => {
  it('unmounting the panel while its ask runs aborts that ask, as EE2 remounting CheckedItem does (S6 R23a)', async () => {
    const signals: AbortSignal[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (path: string, init: { readonly signal?: AbortSignal }) => {
        if (path === '/ew/price' && init.signal !== undefined) {
          signals.push(init.signal);
        }
        return new Promise(() => undefined);
      }),
    );
    const panel = mount(EwPricePanel, { props: { item: rare } });
    await vi.advanceTimersByTimeAsync(0);
    expect(signals.map((signal) => signal.aborted)).toEqual([false]);

    panel.unmount();

    expect(signals.map((signal) => signal.aborted)).toEqual([true]);
  });

  it('the barrel name 0001 registers is the wrapper, a parsed rare asks POST /ew/price once with its raw text and the unit and PricePanel draws the ok answer, a second press of the same item asks again', async () => {
    expect(PricePanel).toBe(EwPricePanel);
    const { config } = fakeHost({ unit: 'exalted', suggestAutoCopy: false });
    const calls = stubFetch(OK_ANSWER);
    const panel = mount(EwPricePanel, { props: { item: rare } });
    await vi.runAllTimersAsync();
    expect(calls).toEqual([priceCall({ game: 'poe2', itemText: RING_TEXT, unit: 'exalted' })]);
    expect(panel.get('.ew-price-panel').classes()).toContain('ew-view-ok');
    expect(panel.get('.ew-price').text()).toBe('40');

    // A second press on the same item: EE2 parses it into a new object, and the panel asks again (the daemon's
    // cache answers), so a failed or old answer never stays drawn.
    await panel.setProps({ item: { ...rare } });
    await vi.runAllTimersAsync();
    expect(calls).toEqual([
      priceCall({ game: 'poe2', itemText: RING_TEXT, unit: 'exalted' }),
      priceCall({ game: 'poe2', itemText: RING_TEXT, unit: 'exalted' }),
    ]);

    // The unit is EE2's coreCurrency: the user switching it asks again in the new unit.
    config.coreCurrency = 'chaos';
    await vi.runAllTimersAsync();
    expect(calls[2]).toBe(priceCall({ game: 'poe2', itemText: RING_TEXT, unit: 'chaos' }));
    expect(calls).toHaveLength(3);
  });

  it('a price of 3 chaos asked in exalted is drawn in chaos with the exalted in brackets, and auto-copied in exalted as asked (S20 R33)', async () => {
    const { sent } = fakeHost({ unit: 'exalted', suggestAutoCopy: true });
    stubFetch({
      ...OK_ANSWER,
      price: { amount: 3, currency: 'chaos' },
      rates: { divine: 40, exalted: 1 / 30 },
      band: { low: 3, high: 3 },
      shown: { unit: 'exalted', price: 90, band: { low: 90, high: 90 }, info: null },
    });
    const panel = mount(EwPricePanel, { props: { item: rare } });
    await vi.runAllTimersAsync();

    expect(panel.get('.ew-shown').text()).toBe('3 chaos (90 exalted)');
    expect(JSON.stringify(sent)).toContain('90 exalted');
  });

  it('a second press on the same item after an ok answer asks again and its cached answer is not auto-copied, a later settings read asks nothing', async () => {
    const { config, sent } = fakeHost({ unit: 'exalted', suggestAutoCopy: true });
    const replayed = {
      ...OK_ANSWER,
      cached: true,
      ageMinutes: 5,
      spend: { searches: 0, fetches: 0 },
    };
    const answers = [OK_ANSWER, replayed, OK_ANSWER];
    const calls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (path: string, init: Init) => {
        record(calls, path, init.body);
        // Only a price ask takes the next answer; a limit read gets the ok answer, which is no status.
        const answer = path === '/ew/price' ? (answers.shift() ?? OK_ANSWER) : OK_ANSWER;
        return Promise.resolve({
          status: 200,
          text: async () => Promise.resolve(JSON.stringify(answer)),
        });
      }),
    );
    const panel = mount(EwPricePanel, { props: { item: rare } });
    await vi.runAllTimersAsync();
    await panel.setProps({ item: { ...rare } });
    await vi.runAllTimersAsync();
    expect(calls).toHaveLength(2);
    expect(panel.get('.ew-price').text()).toBe('40');
    expect(sent).toHaveLength(1);

    // A settings read on the re-pressed item asks nothing.
    config.suggestAutoCopy = false;
    await vi.runAllTimersAsync();
    expect(calls).toHaveLength(2);
  });

  it('a settings change that leaves the item and the unit as they were asks nothing, even after a refused answer', async () => {
    const { config } = fakeHost({ unit: 'exalted', suggestAutoCopy: false });
    const calls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (path: string, init: Init) => {
        calls.push(`${path} ${init.body ?? ''}`);
        const refused = { ok: false, error: 'rate limited', reason: 'rate-limited' };
        return Promise.resolve({
          status: 429,
          text: async () => Promise.resolve(JSON.stringify(refused)),
        });
      }),
    );
    mount(EwPricePanel, { props: { item: rare } });
    // S21 R29: the limit strip reads once a second while a 429 is shown, so time advances by a bound, never drained.
    await vi.advanceTimersByTimeAsync(2000);
    const asks = calls.filter((c) => c.startsWith('/ew/price')).length;
    expect(asks).toBe(1);

    config.suggestAutoCopy = true;
    await vi.advanceTimersByTimeAsync(2000);
    expect(calls.filter((c) => c.startsWith('/ew/price'))).toHaveLength(asks);
  });

  it('a stored coreCurrency chaos is the first ask unit', async () => {
    fakeHost({ unit: 'chaos', suggestAutoCopy: false });
    const calls = stubFetch(OK_ANSWER);
    mount(EwPricePanel, { props: { item: rare } });
    await vi.runAllTimersAsync();
    expect(calls).toEqual([priceCall({ game: 'poe2', itemText: RING_TEXT, unit: 'chaos' })]);
  });

  it("an ok answer sends user-action set-clipboard with the shown price and unit over main's bus when suggestAutoCopy is on, and nothing when it is off", async () => {
    const on = fakeHost({ unit: 'exalted', suggestAutoCopy: true });
    stubFetch(OK_ANSWER);
    const copiedPanel = mount(EwPricePanel, { props: { item: rare } });
    await vi.runAllTimersAsync();
    expect(copiedPanel.get('.ew-copy-mark').text()).toBe('copied 40 exalted');
    expect(on.sent).toEqual([
      {
        name: 'CLIENT->MAIN::user-action',
        payload: { action: 'set-clipboard', text: '40 exalted' },
      },
    ]);

    const off = fakeHost({ unit: 'exalted', suggestAutoCopy: false });
    const silent = mount(EwPricePanel, { props: { item: rare } });
    await vi.runAllTimersAsync();
    expect(off.sent).toEqual([]);
    expect(silent.find('.ew-copy-mark').exists()).toBe(false);
  });

  it('an unidentified item EE2 resolved to a unique asks with its refName, an unresolved one without, and a clicked candidate asks again with that name', async () => {
    const calls = stubFetch(CANDIDATES_ANSWER);
    const resolved = {
      rawText: UNID_TEXT,
      isUnidentified: true,
      info: { namespace: 'UNIQUE', refName: 'Andvarius' },
    };
    const panel = mount(EwPricePanel, { props: { item: resolved } });
    await vi.runAllTimersAsync();

    const unresolved = {
      rawText: `${UNID_TEXT}\n`,
      isUnidentified: true,
      info: { namespace: 'ITEM', refName: 'Gold Ring' },
    };
    await panel.setProps({ item: unresolved });
    await vi.runAllTimersAsync();
    expect(panel.get('.ew-price-panel').classes()).toContain('ew-view-candidates');

    await panel.get('.ew-candidate').trigger('click');
    await vi.runAllTimersAsync();
    expect(calls).toEqual([
      priceCall({ game: 'poe2', itemText: UNID_TEXT, unit: 'exalted', unidUnique: 'Andvarius' }),
      priceCall({ game: 'poe2', itemText: `${UNID_TEXT}\n`, unit: 'exalted' }),
      priceCall({
        game: 'poe2',
        itemText: `${UNID_TEXT}\n`,
        unit: 'exalted',
        unidUnique: 'Ventor',
      }),
    ]);
  });
});
