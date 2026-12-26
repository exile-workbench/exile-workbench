// @layer unit. S15a R5 (amended 20.12.2026): a table row is one Tab stop, the arrow keys move inside it and between rows.
// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defineComponent, h, ref, useTemplateRef } from 'vue';
import { useRowStops } from './row-stops.ts';

const Table = defineComponent({
  setup: (_, { expose }) => {
    const firstOff = ref(false);
    expose({ firstOff });
    const { onFocusin, onKeydown } = useRowStops(useTemplateRef<HTMLElement>('root'));
    return () =>
      h(
        'div',
        { ref: 'root', onFocusin, onKeydown },
        ['a', 'b'].map((row) =>
          h('div', { class: 'ew-stops' }, [
            h('button', { id: `${row}1`, disabled: firstOff.value }, '1'),
            h('button', { id: `${row}2` }, '2'),
          ]),
        ),
      );
  },
});

const stops = (): string[] =>
  [...document.querySelectorAll<HTMLElement>('button')]
    .filter((b) => b.tabIndex === 0)
    .map((b) => b.id);

const press = (key: string): void => {
  document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
};

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
});

describe('useRowStops', () => {
  it('each row is one Tab stop, right and left move inside it, down and up to the same control of the next row', () => {
    const wrapper = mount(Table, { attachTo: document.body });
    expect(stops()).toEqual(['a1', 'b1']);
    document.getElementById('a1')?.focus();
    press('ArrowRight');
    expect(document.activeElement?.id).toBe('a2');
    expect(stops()).toEqual(['a2', 'b1']);
    press('ArrowRight');
    expect(document.activeElement?.id).toBe('a2');
    press('ArrowDown');
    expect(document.activeElement?.id).toBe('b2');
    press('ArrowUp');
    press('ArrowLeft');
    expect(document.activeElement?.id).toBe('a1');
    wrapper.unmount();
  });

  it('a row whose first control is switched off stops at its next one', async () => {
    const wrapper = mount(Table, { attachTo: document.body });
    Object.assign(wrapper.vm, { firstOff: true });
    await wrapper.vm.$nextTick();
    expect(stops()).toEqual(['a2', 'b2']);
    wrapper.unmount();
  });
});
