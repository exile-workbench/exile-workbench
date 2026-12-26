// @layer unit. S24 R15, AC9: the PoE1 panel names its currencies from the one currency-name map: an answer in chaos
// with a divine alternative reads Chaos Orb and Divine Orb, never a second map's word.
// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { currencyName } from '../currency-name/names.ts';
import Poe1PricePanel from './Poe1PricePanel.vue';

const RARE = 'Item Class: Rings\r\nRarity: Rare\r\nGale Loop\r\nRuby Ring\r\n';

// A PoE1 ok answer (S23 R34's shape, the PoE2 panel test's answer with the PoE1 members): shown in chaos, alt in divine.
const POE1_ANSWER = {
  ok: true,
  league: 'Mercenaries',
  game: 'poe1',
  status: 'ok',
  price: { amount: 120, currency: 'chaos' },
  divine: 0.8,
  rates: { divine: 150, exalted: 12 },
  ratesFrom: {
    source: 'archived',
    downloadedMs: 1791756000000,
    bodySha256: 'e36aedc27fe80e8dd151923d12b4422ad8a89b23d4938d9cf3e097f64f2c02e1',
    overviewId: 41,
  },
  basis: 'anchor',
  band: { low: 120, high: 130 },
  floor: null,
  comparables: 20,
  queryId: 'search-2',
  rung: 2,
  spend: { searches: 2, fetches: 3 },
  cached: false,
  ageMinutes: 0,
  form: 'itemText',
  warnings: [],
  shown: {
    unit: 'chaos',
    price: 120,
    band: { low: 120, high: 130 },
    info: null,
    alt: { amount: 0.8, unit: 'divine' },
  },
} as const;

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** The price window's panel on a rare item, once `answer` came. */
const drawn = async (answer: object) => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (path: string) =>
      Promise.resolve({
        status: 200,
        text: async () => Promise.resolve(path === '/ew/price' ? JSON.stringify(answer) : '{}'),
      }),
    ),
  );
  const panel = mount(Poe1PricePanel, { props: { item: { rawText: RARE } } });
  await vi.advanceTimersByTimeAsync(0);
  await vi.advanceTimersByTimeAsync(0);
  return panel;
};

describe('PoE1 currency titles', () => {
  it('an answer in chaos with chaos and divine chips titles them Chaos Orb and Divine Orb from currency-name', async () => {
    const panel = await drawn(POE1_ANSWER);

    const unit = panel.find('.ew-unit');
    expect(unit.exists()).toBe(true);
    expect(unit.text()).toBe(currencyName('chaos'));
    expect(unit.text()).toBe('Chaos Orb');
    expect(panel.find('.ew-alt').text()).toContain('Divine Orb');
    // S20 R33 is PoE2's: a chaos price keeps its share of a divine in brackets.
    expect(panel.get('.ew-shown').text()).toBe('120 Chaos Orb (0.8 Divine Orb)');
    expect(panel.text()).not.toMatch(/\b\d+(?:\.\d+)? chaos\b/u);
    panel.unmount();
  });

  it('S20 R34: what a few sellers ask reads in the same words', async () => {
    const chaos = { amount: 2, currency: 'chaos', name: 'Chaos Orb' };
    const panel = await drawn({
      ...POE1_ANSWER,
      ...{ status: 'insufficient_data', price: null, divine: null, basis: null, band: null },
      comparables: 4,
      warnings: ['too few similar items: 4 for sale, a price needs at least 5'],
      shown: {
        ...{ unit: 'chaos', price: null, band: null, info: null },
        market: { asks: null, comparables: 4, outliers: 0, own: 0 },
      },
      fewAsks: [{ amount: 22, currency: 'exalted', name: 'Exalted Orb' }, chaos, chaos, chaos],
    });

    expect(panel.get('.ew-few-asks').text()).toBe('they ask 22 Exalted Orb, 2, 2 and 2 Chaos Orb');
    panel.unmount();
  });
});
