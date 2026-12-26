// @layer module. S16 AC57 (component, as launcher.test.ts): the Log in button of a Configure page the overlay opened, over the shared fake daemon.
// @vitest-environment happy-dom
import { Badge } from '@exile-workbench/ui/components/badge';
import { mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { nextTick } from 'vue';
import { fakeDaemon, ok, statusOf } from '../hub-daemon.testing.ts';
import { HUB_DEPS } from '../shell/deps.ts';
import LauncherApp from './LauncherApp.vue';

// The fake reads resolve in microtasks: a few ticks settle them with no real timer.
const settle = async (): Promise<void> => {
  for (let tick = 0; tick < 12; tick += 1) {
    await nextTick();
  }
};

const pageAt = async (search: string) => {
  window.history.replaceState(null, '', search);
  const daemon = fakeDaemon((path) => {
    if (path === '/status') {
      return ok({ ...statusOf({}), session: false });
    }
    return path === '/settings'
      ? ok({
          ok: true,
          sections: [{ name: 'trade', schema: null, value: {}, restartNeeded: true }],
        })
      : { kind: 'down', cause: 'no GGG in a test' };
  });
  const wrapper = mount(LauncherApp, {
    props: { nowMs: () => 0 },
    global: { provide: { [HUB_DEPS]: daemon.deps } },
  });
  await settle();
  const button = wrapper.findAll('button').find((b) => b.text() === 'Log in');
  const reads = (): number => daemon.paths.filter((path) => path === '/status').length;
  return { wrapper, button, reads };
};

// Vue's devtools hook arms a timer at the first createApp: fake timers keep the layer off the real one.
beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  window.history.replaceState(null, '', '/');
});

describe('Log in beside the paste field', () => {
  it('a browser tab is offered no button', async () => {
    const { wrapper, button } = await pageAt('/?game=poe2');
    expect(wrapper.text()).toContain('Trade session');
    expect(button).toBeUndefined();
  });

  it('the button asks for the login window, and the saved signal shows saved and reads /status again until the page is gone', async () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    const { wrapper, button, reads } = await pageAt('/?game=poe2&login=1');
    expect(wrapper.text()).toContain('press Log in under Trade session');
    await button?.trigger('click');
    expect(open.mock.calls).toEqual([['/hub/session-login']]);

    const before = reads();
    const badges = (): readonly string[] =>
      wrapper.findAllComponents(Badge).map((badge) => badge.text());
    expect(badges()).not.toContain('saved');
    window.dispatchEvent(new Event('ew-session-saved'));
    await settle();
    expect(badges()).toContain('saved');
    expect(reads()).toBe(before + 1);

    wrapper.unmount();
    window.dispatchEvent(new Event('ew-session-saved'));
    expect(reads()).toBe(before + 1);
  });
});
