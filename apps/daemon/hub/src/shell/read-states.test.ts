// @layer unit. S14 HS5: the two states of a screen's read, pending shown only past 300 ms and failed with what to do and a Retry.
// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readErrorText } from './api.ts';
import ReadFailed from './ReadFailed.vue';
import ReadPending from './ReadPending.vue';

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('ReadPending', () => {
  it('shows nothing for 300 ms, then Loading, and arms no timer once it is gone', async () => {
    const pending = mount(ReadPending);
    await vi.advanceTimersByTimeAsync(299);
    expect(pending.find('[role="status"]').exists()).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(pending.get('[role="status"]').text()).toBe('Loading');

    const quick = mount(ReadPending);
    await vi.advanceTimersByTimeAsync(100);
    const armed = vi.getTimerCount();
    quick.unmount();
    expect(vi.getTimerCount()).toBe(armed - 1);
  });
});

describe('ReadFailed', () => {
  it('a daemon that does not answer names what to do, and Retry asks again and takes no second press while it works', async () => {
    const failed = mount(ReadFailed, {
      props: { reason: readErrorText({ kind: 'down', cause: 'x' }) },
    });
    expect(failed.attributes('role')).toBe('alert');
    expect(failed.text()).toContain('The daemon does not answer');
    expect(failed.text()).toContain('Start the overlay if it is closed, then retry.');
    await failed.get('button').trigger('click');
    expect(failed.emitted('retry')).toHaveLength(1);

    await failed.setProps({ busy: true });
    expect(failed.get('button').text()).toBe('Retrying');
    expect(failed.get('button').attributes('aria-disabled')).toBe('true');
    await failed.get('button').trigger('click');
    expect(failed.emitted('retry')).toHaveLength(1);
  });

  it('any other failure names its reason beside the same Retry', () => {
    const failed = mount(ReadFailed, { props: { reason: 'HTTP 500' } });
    expect(failed.text()).toContain('The daemon could not answer');
    expect(failed.text()).toContain('HTTP 500');
    expect(failed.text()).not.toContain('Start the overlay');
    expect(failed.get('button').text()).toBe('Retry');
  });
});
