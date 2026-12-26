// @layer unit. S31 AC1, R1: the mounted shell's header names the league of the picked game. S14 R21: its Configure link opens the settings page for that game.
// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from './App.vue';
import { fakeBus, fakeDaemon, ok, statusOf } from './hub-daemon.testing.ts';

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  window.location.hash = '';
});
afterEach(() => {
  vi.useRealTimers();
});

describe('App header per game', () => {
  it('reads the PoE2 league, and the PoE1 one after a press of PoE1', async () => {
    const { deps } = fakeDaemon((path) =>
      ok(
        path === '/status'
          ? statusOf({ poe1League: 'Mercenaries', poe2League: 'Rise of the Abyssal' })
          : { ok: true, screens: [] },
      ),
    );
    const app = mount(App, { props: { bus: fakeBus(), deps }, attachTo: document.body });
    await vi.advanceTimersByTimeAsync(0);
    const header = (): string => app.get('header').text();
    expect(header()).toContain('Rise of the Abyssal');
    expect(header()).not.toContain('Mercenaries');
    const configure = () => app.get('header a').attributes('href');
    expect(app.get('header a').text()).toBe('Configure');
    expect(configure()).toBe('/hub/launcher.html?game=poe2');
    await app
      .findAll('header button')
      .find((b) => b.text() === 'PoE1')
      ?.trigger('click');
    expect(header()).toContain('Mercenaries');
    expect(configure()).toBe('/hub/launcher.html?game=poe1');
    expect(header()).not.toContain('Rise of the Abyssal');
    app.unmount();
  });
});
