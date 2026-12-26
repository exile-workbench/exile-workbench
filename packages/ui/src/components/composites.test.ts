// @layer unit. S14 AC36, R34: the kit's composites mount with no Vue warning and keep their contracts.
// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Banner } from './banner/index.ts';
import { Panel } from './panel/index.ts';
import { formatAmount } from './price-text/price-format.ts';
import { SearchField } from './search-field/index.ts';
import { WindowedRows } from './windowed-rows/index.ts';
import { windowOf } from './windowed-rows/window.ts';

// Vue's dev build arms a devtools timer at its first mount.
beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('kit composites', () => {
  it('panel renders its actions slot in its head, banner error carries role alert and info role status, search-field emits the empty string on Escape, formatAmount drops trailing zeros and rounds from 100 up, windowed-rows over 10000 rows of 32 px in 320 px holds at most 26 rows, each mounting with no Vue warning', async () => {
    const warnings: string[] = [];
    const global = {
      config: {
        warnHandler: (message: string) => {
          warnings.push(message);
        },
      },
    };

    const panel = mount(Panel, {
      props: { title: 'Jobs' },
      slots: { default: '<p>body</p>', actions: '<button>refresh</button>' },
      global,
    });
    const head = panel.find('header');
    expect(head.text()).toContain('Jobs');
    expect(head.find('button').text()).toBe('refresh');
    expect(panel.text()).toContain('body');

    const error = mount(Banner, {
      props: { kind: 'error', text: 'the daemon does not answer' },
      global,
    });
    expect(error.attributes('role')).toBe('alert');
    expect(error.text()).toBe('the daemon does not answer');
    expect(mount(Banner, { props: { kind: 'warn', text: 'w' }, global }).attributes('role')).toBe(
      'alert',
    );
    expect(mount(Banner, { props: { kind: 'info', text: 'i' }, global }).attributes('role')).toBe(
      'status',
    );

    const search = mount(SearchField, {
      props: { modelValue: 'mirror', ariaLabel: 'search' },
      global,
    });
    expect(search.find('button').exists()).toBe(true);
    await search.find('input').trigger('keydown', { key: 'Escape' });
    expect(search.emitted('update:modelValue')).toEqual([['']]);
    expect(
      mount(SearchField, { props: { modelValue: '' }, global })
        .find('button')
        .exists(),
    ).toBe(false);

    expect([formatAmount(1.5), formatAmount(0.123), formatAmount(2), formatAmount(99.999)]).toEqual(
      ['1.5', '0.12', '2', '100'],
    );

    const items = Array.from({ length: 10000 }, (_, i) => i);
    const rows = mount(WindowedRows, {
      props: { items, rowHeight: 32, height: 320 },
      slots: { row: '<span class="row">{{ params.item }}</span>' },
      global,
    });
    expect(rows.findAll('.row').length).toBeLessThanOrEqual(10 + 2 * 8);
    expect(rows.findAll('.row')[0]?.text()).toBe('0');
    expect(windowOf(3200, 320, 32, 10000, 8)).toEqual({ first: 92, last: 118 });
    expect(windowOf(0, 320, 32, 5, 8)).toEqual({ first: 0, last: 5 });
    expect(warnings).toEqual([]);
  });
});
