// @layer unit. S15a AC29, R28: the meter clamps its percent, reports it to assistive tech and colours the bar by its tone.
// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Meter } from './index.ts';

// Vue's dev build arms a devtools timer at its first mount.
beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('Meter', () => {
  it('pct 140 danger and pct -5 null clamp to 100 and 0 with aria-valuenow and the danger and neutral bar', () => {
    const over = mount(Meter, { props: { pct: 140, tone: 'danger' } });
    const under = mount(Meter, { props: { pct: -5, tone: null } });
    const overBar = over.get('[role="meter"] > div');
    const underBar = under.get('[role="meter"] > div');

    expect(over.get('[role="meter"]').attributes()).toMatchObject({
      'aria-valuenow': '100',
      'aria-valuemin': '0',
      'aria-valuemax': '100',
    });
    expect(under.get('[role="meter"]').attributes('aria-valuenow')).toBe('0');
    expect(overBar.attributes('style')).toContain('width: 100%');
    expect(underBar.attributes('style')).toContain('width: 0%');
    expect(overBar.classes()).toContain('bg-ew-neg');
    expect(underBar.classes()).toContain('bg-ew-2');
    expect(underBar.classes()).not.toContain('bg-ew-neg');
    expect(underBar.classes()).not.toContain('bg-ew-warn');
  });
});
