// @layer unit. S14 HS6: the picked segment is painted by aria-pressed, which a tooltip around it does not overwrite, and the group is one tab stop with arrow keys.
// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defineComponent, h, type VNode } from 'vue';
import { Tooltip, TooltipProvider, TooltipTrigger } from '../tooltip/index.ts';
import { ToggleGroup, ToggleGroupItem } from './index.ts';

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
});

const item = (value: string): VNode => h(ToggleGroupItem, { value }, () => value);
const wrapped = (value: string): VNode =>
  h(Tooltip, { key: value }, () => [h(TooltipTrigger, { asChild: true }, () => item(value))]);

const mountGroup = (segment: (value: string) => VNode) =>
  mount(
    defineComponent({
      setup: () => () =>
        h(TooltipProvider, null, () =>
          h(ToggleGroup, { modelValue: 'b', ariaLabel: 'pick' }, () =>
            ['a', 'b', 'c'].map(segment),
          ),
        ),
    }),
    { attachTo: document.body },
  );

// The classes that paint an element now: a plain one, and a state-bound one whose attribute matches.
const STATES = [
  { prefix: 'aria-pressed:', attribute: 'aria-pressed', on: 'true' },
  { prefix: 'data-[state=on]:', attribute: 'data-state', on: 'on' },
] as const;
const painted = (button: Element | undefined): readonly string[] =>
  [...(button?.classList ?? [])].flatMap((name) => {
    const state = STATES.find(({ prefix }) => name.startsWith(prefix));
    if (state === undefined) {
      return [name];
    }
    return button?.getAttribute(state.attribute) === state.on
      ? [name.slice(state.prefix.length)]
      : [];
  });

describe('ToggleGroup', () => {
  it('paints the picked segment with the selected fill and full ink inside a tooltip as without one', () => {
    for (const segment of [item, wrapped]) {
      const group = mountGroup(segment);
      const buttons = group.findAll('button').map((button) => button.element);
      expect(painted(buttons[1])).toEqual(
        expect.arrayContaining(['bg-ew-selected', 'text-ew-text']),
      );
      expect(painted(buttons[0])).not.toContain('bg-ew-selected');
      group.unmount();
    }
  });

  it('is one tab stop on its pick, and an arrow key moves to the next segment inside a tooltip', async () => {
    const group = mountGroup(wrapped);
    const [, second, third] = group.findAll('button');
    await vi.advanceTimersByTimeAsync(0);
    group.find<HTMLElement>('[role="group"]').element.focus();
    await vi.advanceTimersByTimeAsync(0);
    expect(document.activeElement).toBe(second?.element);
    await second?.trigger('keydown', { key: 'ArrowRight' });
    await vi.advanceTimersByTimeAsync(0);
    expect(document.activeElement).toBe(third?.element);
    expect(group.findAll('button[tabindex="0"]')).toHaveLength(1);
  });
});
