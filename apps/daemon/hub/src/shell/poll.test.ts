// @layer unit. S14 AC35, R33: usePoll never reads at mount, ticks only while visible, ticks once when shown, and stops on unmount and on stopAll.
// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defineComponent, h } from 'vue';
import { stopAll, usePoll } from './poll.ts';

// The document's hidden flag, owned by the test: hide and show announce the change, reset does not.
const createVisibility = (): {
  readonly isHidden: () => boolean;
  readonly reset: () => void;
  readonly hide: () => void;
  readonly show: () => void;
} => {
  let hidden = false;
  const announce = (): void => {
    document.dispatchEvent(new Event('visibilitychange'));
  };
  return {
    isHidden: () => hidden,
    reset: () => {
      hidden = false;
    },
    hide: () => {
      hidden = true;
      announce();
    },
    show: () => {
      hidden = false;
      announce();
    },
  };
};
const visibility = createVisibility();

beforeEach(() => {
  vi.useFakeTimers();
  visibility.reset();
  Object.defineProperty(document, 'hidden', { configurable: true, get: visibility.isHidden });
});
afterEach(() => {
  vi.useRealTimers();
});

const poller = (read: () => void): ReturnType<typeof mount> =>
  mount(
    defineComponent({
      setup: () => {
        usePoll(read, 1000);
        return () => h('p', 'polling');
      },
    }),
  );

describe('usePoll', () => {
  it('no read at mount, one at 1000 and 2000 ms, none while hidden, one at once when shown, none after unmount or stopAll', () => {
    const read = vi.fn();
    const wrapper = poller(read);
    expect(read).toHaveBeenCalledTimes(0);
    vi.advanceTimersByTime(1000);
    expect(read).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1000);
    expect(read).toHaveBeenCalledTimes(2);

    visibility.hide();
    vi.advanceTimersByTime(5000);
    expect(read).toHaveBeenCalledTimes(2);

    visibility.show();
    expect(read).toHaveBeenCalledTimes(3);
    vi.advanceTimersByTime(1000);
    expect(read).toHaveBeenCalledTimes(4);

    wrapper.unmount();
    vi.advanceTimersByTime(5000);
    visibility.show();
    expect(read).toHaveBeenCalledTimes(4);

    const second = vi.fn();
    poller(second);
    vi.advanceTimersByTime(1000);
    expect(second).toHaveBeenCalledTimes(1);
    stopAll();
    vi.advanceTimersByTime(5000);
    visibility.show();
    expect(second).toHaveBeenCalledTimes(1);
    const late = vi.fn();
    poller(late);
    vi.advanceTimersByTime(5000);
    expect(late).toHaveBeenCalledTimes(0);
  });
});
