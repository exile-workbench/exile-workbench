// @layer module. S15c Task 7 (R21, R29, R31; AC39): the Economy table's columns, its windowed body and the near-end emit.
// @vitest-environment happy-dom
import type { EconomyRow } from '@exile-workbench/contracts';
import { LINES_VARY_TIP } from '@exile-workbench/contracts/lines-vary';
import { mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import EconomyTable from './EconomyTable.vue';

const line = (i: number, over: Partial<EconomyRow> = {}): EconomyRow => ({
  category: 'Currency',
  name: `Line ${String(i)}`,
  variant: null,
  chaos: 1000 - i,
  last7Pct: null,
  series: [],
  thin: false,
  ...over,
});

const mountTable = (rows: readonly EconomyRow[]) =>
  mount(EconomyTable, {
    props: { rows, sortKey: 'chaos', sortDir: 'desc', unit: 'div', unitChaos: 200 },
    attachTo: document.body,
  });

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
});

describe('EconomyTable', () => {
  it('1000 loaded rows put at most 120 rows in the DOM', () => {
    const wrapper = mountTable(Array.from({ length: 1000 }, (_, i) => line(i)));
    const shown = wrapper.findAll('.economy-row');
    expect(shown.length).toBeGreaterThan(0);
    expect(shown.length).toBeLessThanOrEqual(120);
    wrapper.unmount();
  });

  it('the four columns print name with muted variant and the thin Badge, category with its mark and no edge stripe, the price with no link and the capped percentage, and no rows print no lines match this filter', () => {
    const wrapper = mountTable([
      line(1, {
        name: 'Astramentis',
        variant: 'Onyx Amulet',
        category: 'UniqueAccessories',
        chaos: 400,
        last7Pct: 1234.5,
        series: [0, null, 20, 1234.5],
        thin: true,
      }),
      line(2, { name: 'Iron Rune', category: 'Runes', chaos: 2, last7Pct: -2 }),
    ]);
    const heads = wrapper.findAll('[role="columnheader"]').map((h) => h.text());
    expect(heads).toEqual(['Name', 'Category', 'Price', '7 days']);
    const [first, second] = wrapper.findAll('.economy-row');
    const cells = first?.findAll('[role="cell"]') ?? [];
    expect(cells).toHaveLength(4);
    expect(cells[0]?.text()).toContain('Astramentis');
    expect(cells[0]?.find('.text-ew-2').text()).toBe('Onyx Amulet');
    expect(cells[0]?.text()).toContain('thin');
    expect(cells[1]?.text()).toBe('Unique accessories');
    expect(cells[1]?.find('.rounded-full').attributes('style')).toContain('var(--w-cat-blue)');
    expect(wrapper.html()).not.toContain('border-left');
    expect(cells[2]?.text()).toContain('2 div');
    expect(cells[2]?.find('a').exists()).toBe(false);
    expect(cells[3]?.text()).toContain('over 999 %');
    expect(cells[3]?.find('svg').attributes('aria-label')).toBe('Astramentis 7 days');
    expect(second?.findAll('[role="cell"]')[3]?.find('.text-ew-neg').text()).toBe('−2 %');
    expect(wrapper.find('[title]').exists()).toBe(false);
    wrapper.unmount();

    const empty = mountTable([]);
    expect(empty.text()).toContain('no lines match this filter');
    empty.unmount();
  });

  it('the price of a unique whose lines vary is "about" and focusable for its tooltip, any other stays the bare amount', () => {
    const wrapper = mountTable([line(1, { chaos: 400, linesVary: true }), line(2, { chaos: 400 })]);
    const prices = wrapper.findAll('.economy-row').map((r) => r.findAll('[role="cell"]')[2]);
    expect(prices.map((cell) => cell?.text())).toEqual(['about 2 div', '2 div']);
    expect(prices.map((cell) => cell?.find('[tabindex="0"]').exists())).toEqual([true, false]);
    expect(LINES_VARY_TIP).toBe(
      'poe.ninja has one price for all copies. The lines differ, so a copy can cost less or far more.',
    );
    wrapper.unmount();
  });

  it('scrolling to the last overscan row emits near-end once, and once more when a failure is over', async () => {
    const wrapper = mountTable(Array.from({ length: 300 }, (_, i) => line(i)));
    const box = wrapper.find('.economy-body .overflow-y-auto');
    box.element.scrollTop = 100 * 32;
    await box.trigger('scroll');
    expect(wrapper.emitted('nearEnd')).toBeUndefined();
    box.element.scrollTop = 300 * 32 - 640;
    await box.trigger('scroll');
    await box.trigger('scroll');
    expect(wrapper.emitted('nearEnd')).toHaveLength(1);
    // The page asked for failed, and the failure went away with no new line.
    await wrapper.setProps({ stalled: true });
    await wrapper.setProps({ stalled: false });
    await box.trigger('scroll');
    expect(wrapper.emitted('nearEnd')).toHaveLength(2);
    await wrapper.findAll('[role="columnheader"] button')[0]?.trigger('click');
    expect(wrapper.emitted('sort')).toEqual([['name']]);
    wrapper.unmount();
  });
});
