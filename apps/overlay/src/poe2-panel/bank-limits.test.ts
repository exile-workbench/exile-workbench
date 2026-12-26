// @layer unit. EE2's Rate limiting popup reads the bank only while it is on screen and names EE2's own queue;
// the bank's reads and view moved to the price panel's limits (S21 R29, `packages/price-panel/src/limits.test.ts`).
// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defineComponent, h } from 'vue';
import { bankPopupShown, ee2QueueLine, useBankLimits } from './bank-limits.ts';

describe('bankPopupShown', () => {
  // EE2 keeps the price window mounted while hidden: the saved popup flag alone would poll forever (review C1).
  it('is true only while the popup flag is on and the price window wants show', () => {
    expect([
      bankPopupShown({ showRateLimitState: true, wmWants: 'hide' }),
      bankPopupShown({ showRateLimitState: false, wmWants: 'show' }),
      bankPopupShown({ showRateLimitState: true, wmWants: 'show' }),
    ]).toEqual([false, false, true]);
  });
});

describe('ee2QueueLine', () => {
  // The button also turns red on EE2's own queue, so the popup names it (review W4).
  it('sums the queued of every EE2 rule, null when nothing waits', () => {
    expect(ee2QueueLine([{ queue: 0 }, { queue: 0 }])).toBeNull();
    expect(ee2QueueLine([{ queue: 2 }, { queue: 1 }])).toBe('EE2 queue: 3');
  });
});

describe('useBankLimits', () => {
  // Vue's mount and the reads' interval run on fake time in the unit layer.
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("0009's call reads GET /ew/status on main's own origin while shown, with no fetch of its own", async () => {
    const reads: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (path: string, init: { readonly method: string }) => {
        reads.push(`${init.method} ${path}`);
        return Promise.resolve({ status: 503, text: async () => Promise.resolve('{}') });
      }),
    );
    const Host = defineComponent({
      setup() {
        const view = useBankLimits(() => true);
        return () => h('div', view.value?.kind ?? 'none');
      },
    });
    const wrapper = mount(Host);
    await vi.advanceTimersByTimeAsync(0);

    expect(reads).toEqual(['GET /ew/status']);
    expect(wrapper.text()).toBe('unavailable');
    wrapper.unmount();
  });
});
