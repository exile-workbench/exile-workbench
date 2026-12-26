// @layer unit. S14 R21, R22, R25, R27: the shell's frame: the tab names the screen and the game, an unknown address is corrected, the load reads each path once, and the screen list's pending and failed states.
// @vitest-environment happy-dom
import type { HubScreensAnswer } from '@exile-workbench/contracts';
import { mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from './App.vue';
import { fakeBus, fakeDaemon, ok, statusOf, type Reply } from './hub-daemon.testing.ts';

const both = { games: ['poe1', 'poe2'], noData: { poe1: 'x', poe2: 'x' }, module: 'm' } as const;
const SCREENS: HubScreensAnswer = {
  ok: true,
  screens: [
    {
      id: 'item',
      section: 'market',
      title: 'Item',
      games: ['poe1', 'poe2'],
      noData: {},
      module: 'm',
    },
    { id: 'jobs', section: 'run', title: 'Jobs', ...both, games: ['poe1', 'poe2'] },
  ],
} as const;

const go = (hash: string): void => {
  window.history.replaceState(null, '', hash);
  window.dispatchEvent(new PopStateEvent('popstate'));
};

const open = (
  screens: () => Reply | Promise<Reply> = () => ok(SCREENS),
  status: () => Reply = () => ok(statusOf({})),
) => {
  const daemon = fakeDaemon(async (path) => (path === '/hub/screens' ? screens() : status()));
  const app = mount(App, { props: { bus: fakeBus(), deps: daemon.deps } });
  return { ...daemon, app };
};

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  sessionStorage.clear();
});
afterEach(() => {
  vi.useRealTimers();
  go('');
});

describe('the shell frame', () => {
  it('the tab names the screen and the game, and follows both', async () => {
    go('#/run/jobs?game=poe2');
    const { app } = open();
    await vi.advanceTimersByTimeAsync(0);
    expect(document.title).toBe('Jobs PoE2 - Hub');
    go('#/market/item?game=poe1');
    await vi.advanceTimersByTimeAsync(0);
    expect(document.title).toBe('Item PoE1 - Hub');
    app.unmount();
  });

  it('an unknown address becomes that of the screen shown instead, with no history entry', async () => {
    go('#/run/nothing?game=poe1&level=warn');
    const entries = window.history.length;
    const { app } = open();
    await vi.advanceTimersByTimeAsync(0);
    expect(window.location.hash).toBe('#/market/item?game=poe1');
    expect(window.history).toHaveLength(entries);
    go('#/run/jobs?game=poe1&level=warn');
    await vi.advanceTimersByTimeAsync(0);
    expect(window.location.hash).toBe('#/run/jobs?game=poe1&level=warn');
    app.unmount();
  });

  it('an address that names no known game takes the game shown, its filters kept', async () => {
    go('#/run/jobs?game=poe3&level=warn');
    const { app } = open();
    await vi.advanceTimersByTimeAsync(0);
    expect(window.location.hash).toBe('#/run/jobs?game=poe2&level=warn');
    app.unmount();
  });

  it("the load with the bus's hello reads the screens and the status once each", async () => {
    go('#/run/jobs?game=poe2');
    const { app, paths, resync } = open();
    resync();
    await vi.advanceTimersByTimeAsync(20);
    expect(paths).toEqual(['/hub/screens', '/status']);
    app.unmount();
  });
});

describe('the screen list', () => {
  it('a pending list says Loading only past 300 ms, never that there are no screens', async () => {
    const { app } = open(async () => new Promise(() => undefined));
    await vi.advanceTimersByTimeAsync(100);
    expect(app.text()).not.toContain('no screens yet');
    expect(app.text()).not.toContain('Loading');
    await vi.advanceTimersByTimeAsync(250);
    expect(app.text()).toContain('Loading');
    app.unmount();
  });

  it('a list that cannot be read shows the one failed block, and its Retry brings the screens', async () => {
    const down = { on: true };
    const answer = (body: unknown): Reply => (down.on ? { kind: 'down', cause: 'x' } : ok(body));
    const { app } = open(
      () => answer(SCREENS),
      () => answer(statusOf({})),
    );
    await vi.advanceTimersByTimeAsync(0);
    expect(app.text()).toContain('The daemon does not answer');
    expect(app.text()).not.toContain('no screens yet');
    expect(app.get('header').text()).not.toContain('league');
    down.on = false;
    await app.get('[role="alert"] button').trigger('click');
    await vi.advanceTimersByTimeAsync(0);
    expect(app.text()).not.toContain('The daemon does not answer');
    expect(app.get('nav').text()).toContain('Item');
    app.unmount();
  });
});
