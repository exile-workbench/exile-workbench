// @layer unit. S14 HS6: one head cell for every table, plain or sortable, as a th or a grid's columnheader.
// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TableHead } from './index.ts';

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

const slots = { default: 'price' } as const;
const STYLE = ['text-ew-fs-1', 'font-medium', 'text-ew-2'] as const;

describe('TableHead', () => {
  it('a plain head is a th of its column with no button, and a grid takes a columnheader of the same style', () => {
    const plain = mount(TableHead, { slots });
    expect(plain.html()).toMatch(/^<th /u);
    expect(plain.attributes('scope')).toBe('col');
    expect(plain.attributes('aria-sort')).toBeUndefined();
    expect(plain.find('button').exists()).toBe(false);
    expect(plain.classes()).toEqual(expect.arrayContaining([...STYLE]));

    const cell = mount(TableHead, { props: { as: 'div', align: 'right' }, slots });
    expect(cell.attributes('role')).toBe('columnheader');
    expect(cell.attributes('scope')).toBeUndefined();
    expect(cell.classes()).toEqual(expect.arrayContaining([...STYLE, 'text-right']));
  });

  it('a sortable head names its direction, has a 24 px button and emits sort on a press', async () => {
    const head = mount(TableHead, { props: { sort: 'none' }, slots });
    expect(head.attributes('aria-sort')).toBe('none');
    expect(head.get('button').classes()).toContain('h-6');
    await head.get('button').trigger('click');
    expect(head.emitted('sort')).toHaveLength(1);

    await head.setProps({ sort: 'desc' });
    expect(head.attributes('aria-sort')).toBe('descending');
    expect(head.get('button').classes()).toContain('text-ew-text');
  });
});
