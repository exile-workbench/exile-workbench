// @layer unit. S14 HS6, R27: a rail is one tab stop on its current item, up and down arrows move inside it, and its focus ring is drawn inside the row.
// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defineComponent, h } from 'vue';
import { Rail, RailItem } from './index.ts';

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
});

describe('Rail', () => {
  it('enters on the current item, moves by arrow keys, and marks a link by aria-current and a button by aria-pressed', async () => {
    const picks: string[] = [];
    const rail = mount(
      defineComponent({
        setup: () => () =>
          h(Rail, { ariaLabel: 'blocks' }, () => [
            h(RailItem, { active: false, href: '#/a' }, () => 'A'),
            h(RailItem, { active: true, href: '#/b' }, () => 'B'),
            h(RailItem, { active: false, onClick: () => picks.push('c') }, () => 'C'),
          ]),
      }),
      { attachTo: document.body },
    );
    const nav = rail.get<HTMLElement>('nav[aria-label="blocks"]');
    const [a, b] = rail.findAll('a');
    const c = rail.get('button');
    expect([a?.attributes('aria-current'), b?.attributes('aria-current')]).toEqual([
      undefined,
      'page',
    ]);
    expect(c.attributes('aria-pressed')).toBe('false');

    await vi.advanceTimersByTimeAsync(0);
    nav.element.focus();
    await vi.advanceTimersByTimeAsync(0);
    expect(document.activeElement).toBe(b?.element);
    await b?.trigger('keydown', { key: 'ArrowDown' });
    await vi.advanceTimersByTimeAsync(0);
    expect(document.activeElement).toBe(c.element);
    await c.trigger('keydown', { key: 'ArrowUp' });
    await vi.advanceTimersByTimeAsync(0);
    expect(document.activeElement).toBe(b?.element);
    expect(rail.findAll('a[tabindex="0"], button[tabindex="0"]')).toHaveLength(1);

    await c.trigger('click');
    expect(picks).toEqual(['c']);
    expect(b?.classes()).toContain('focus-visible:-outline-offset-2');
  });
});
