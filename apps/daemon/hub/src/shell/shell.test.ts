// @layer unit. S14 AC26, AC28, AC29, R23, R25, R26: the screen host's empty and refusal states, the header, and Stop's two-click flow, over fake reads and a fake bus (HS9).
// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'; // eslint-disable-line no-restricted-imports, local/unit-layer-io -- a read only: the contracts' own status fixture
import { join } from 'node:path';
import { parseJsonText } from '@exile-workbench/contracts';
import { mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defineComponent, h, ref, type Component } from 'vue';
import type { z } from 'zod';
import App from '../App.vue';
import type { HubAnswer, HubRead } from './api.ts';
import type { BusState } from '@exile-workbench/contracts/hub/bus-client';
import type { BusClient } from './bus.ts';
import type { HubDeps } from './deps.ts';
import type { RegisteredScreen } from './nav.ts';
import ScreenHost from './ScreenHost.vue';

const STATUS_FIXTURE = join(
  import.meta.dirname,
  '../../../../../packages/contracts/fixtures/status/m1.json',
);

const statusWith = (league: string): unknown => {
  const read = parseJsonText(readFileSync(STATUS_FIXTURE, 'utf8'));
  if (!read.ok) {
    throw new Error(`the status fixture is not JSON: ${read.error}`);
  }
  const parsed = read.value;
  const status =
    typeof parsed === 'object' && parsed !== null && 'status' in parsed ? parsed.status : {};
  const base = typeof status === 'object' && status !== null ? status : {};
  const config = 'config' in base && typeof base.config === 'object' ? base.config : {};
  return { ...base, config: { ...config, poe2League: league } };
};

const fakeBus = (state: BusState = 'live'): BusClient & { stopped: { count: number } } => {
  const stopped = { count: 0 };
  return {
    start: () => undefined,
    stop: () => {
      stopped.count += 1;
    },
    visibility: () => undefined,
    on: () => () => undefined,
    onResync: () => () => undefined,
    state: ref(state),
    stopped,
  };
};

const fakeDeps = (
  league: string,
  shutdown: () => Promise<HubAnswer>,
): HubDeps & { posts: { path: string; method: string | undefined }[] } => {
  const posts: { path: string; method: string | undefined }[] = [];
  const bodies: Readonly<Record<string, unknown>> = {
    '/hub/screens': { ok: true, screens: [] },
    '/status': statusWith(league),
  };
  return {
    read: async <T>(path: string, schema: z.ZodType<T>): Promise<HubRead<T>> => {
      const parsed = schema.safeParse(bodies[path]);
      return Promise.resolve(
        parsed.success
          ? { kind: 'ok', status: 200, value: parsed.data }
          : { kind: 'unparsed', detail: parsed.error.message },
      );
    },
    fetch: async (path, init) => {
      posts.push({ path, method: init?.method });
      return shutdown();
    },
    on: () => () => undefined,
    onResync: () => () => undefined,
    posts,
  };
};

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  window.location.hash = '';
});
afterEach(() => {
  vi.useRealTimers();
});

const screen = (over: Partial<RegisteredScreen>): RegisteredScreen => ({
  id: 'd',
  section: 'market',
  title: 'Stash',
  games: ['poe1'],
  noData: {},
  module: 'm',
  ...over,
});

// Settles pending promises on the fake clock, firing no timer that is not already due.
const flushPromises = async (): Promise<void> => {
  await vi.advanceTimersByTimeAsync(0);
};

const Probe: Component = defineComponent({ render: () => h('p', { class: 'probe' }, 'mounted') });

describe('screen host', () => {
  it('a noData game paints its reason in plain words without mounting, a PoE1-only deep link under PoE2 paints Stash serves PoE1 only, a rejected import paints the screen did not load with the nav clickable', async () => {
    const loads = { count: 0 };
    const loaders = {
      d: async () => {
        loads.count += 1;
        return Promise.resolve(Probe);
      },
    };
    const empty = mount(ScreenHost, {
      props: {
        screen: screen({ games: ['poe1', 'poe2'], noData: { poe1: 'this page is not built yet' } }),
        game: 'poe1',
        query: {},
        loaders,
      },
    });
    await flushPromises();
    expect(empty.text()).toBe('no PoE1 data: this page is not built yet');
    expect(loads.count).toBe(0);

    const foreign = mount(ScreenHost, {
      props: { screen: screen({}), game: 'poe2', query: {}, loaders },
    });
    expect(foreign.text()).toBe('Stash serves PoE1 only');
    expect(loads.count).toBe(0);

    const shown = mount(ScreenHost, {
      props: { screen: screen({}), game: 'poe1', query: { x: '1' }, loaders },
    });
    await flushPromises();
    await vi.runAllTimersAsync();
    expect(shown.find('.probe').exists()).toBe(true);

    const broken = mount(
      defineComponent({
        setup: () => () =>
          h('div', [
            h('a', { class: 'nav', href: '#/run/x' }, 'nav'),
            h(ScreenHost, {
              screen: screen({}),
              game: 'poe1',
              query: {},
              loaders: { d: async () => Promise.reject(new Error('chunk failed')) },
            }),
          ]),
      }),
    );
    await flushPromises();
    await vi.runAllTimersAsync();
    await flushPromises();
    expect(broken.text()).toContain('the screen did not load: reload the page');
    await broken.find('a.nav').trigger('click');
    expect(broken.find('a.nav').attributes('href')).toBe('#/run/x');
  });
});

describe('screen host resync', () => {
  it('an equal screen list after a resync keeps the open screen mounted once', async () => {
    const mounts = { count: 0 };
    const Counted: Component = defineComponent({
      setup: () => {
        mounts.count += 1;
        return () => h('p', { class: 'probe' }, 'mounted');
      },
    });
    const host = mount(ScreenHost, {
      props: {
        screen: screen({}),
        game: 'poe1',
        query: {},
        loaders: { d: async () => Promise.resolve(Counted) },
      },
    });
    await flushPromises();
    await vi.runAllTimersAsync();
    expect(mounts.count).toBe(1);

    // App's resync reads /hub/screens again: an equal list, new objects.
    await host.setProps({ screen: screen({}) });
    await flushPromises();
    await vi.runAllTimersAsync();
    expect(host.find('.probe').exists()).toBe(true);
    expect(mounts.count).toBe(1);
  });
});

describe('header', () => {
  it('shows Hub, live, PoE1 | PoE2 with PoE2 pressed, Forbidden Rites and Stop, and no PoE2 league when empty', async () => {
    const shutdown = async (): Promise<HubAnswer> => Promise.resolve({ kind: 'down', cause: 'x' });
    const app = mount(App, {
      props: { bus: fakeBus('live'), deps: fakeDeps('Forbidden Rites', shutdown) },
      attachTo: document.body,
    });
    await flushPromises();
    const header = app.find('header');
    expect(header.find('h1').text()).toBe('Hub');
    expect(header.text()).toContain('live');
    const segments = header.findAll('button[aria-pressed]');
    expect(segments.map((b) => [b.text(), b.attributes('aria-pressed')])).toEqual([
      ['PoE1', 'false'],
      ['PoE2', 'true'],
    ]);
    expect(header.text()).toContain('Forbidden Rites');
    expect(header.text()).toContain('Stop daemon');
    expect(app.text()).toContain('no screens yet');
    app.unmount();

    const empty = mount(App, {
      props: { bus: fakeBus('reconnecting'), deps: fakeDeps('', shutdown) },
    });
    await flushPromises();
    expect(empty.find('header').text()).toContain('no PoE2 league');
    expect(empty.find('header').text()).toContain('reconnecting');
  });
});

describe('stop', () => {
  it('one click arms for 3000 ms with no request, two clicks send one POST /shutdown with the token, ok paints the stopped page with the bus stopped, a 500 or a rejection paints the banner and keeps the page', async () => {
    const okBus = fakeBus();
    const okDeps = fakeDeps('', async () =>
      Promise.resolve({ kind: 'ok', status: 200, body: { ok: true } }),
    );
    const app = mount(App, { props: { bus: okBus, deps: okDeps } });
    await flushPromises();
    const stop = (): ReturnType<typeof app.find> => app.find('header .ml-auto button');

    await stop().trigger('click');
    expect(stop().text()).toBe('Sure? click again');
    expect(stop().classes()).toContain('bg-ew-neg');
    expect(okDeps.posts).toEqual([]);
    vi.advanceTimersByTime(3000);
    await flushPromises();
    expect(stop().text()).toBe('Stop daemon');
    expect(stop().classes()).not.toContain('bg-ew-neg');

    // A double click and a held Enter arm it and go no further.
    await stop().trigger('click', { detail: 1 });
    await stop().trigger('click', { detail: 2 });
    vi.advanceTimersByTime(399);
    await stop().trigger('click');
    vi.advanceTimersByTime(1);
    await stop().trigger('click', { detail: 2 });
    const held = new KeyboardEvent('keydown', { key: 'Enter', repeat: true, cancelable: true });
    stop().element.dispatchEvent(held);
    expect(held.defaultPrevented).toBe(true);
    await flushPromises();
    expect(okDeps.posts).toEqual([]);
    expect(stop().text()).toBe('Sure? click again');
    await stop().trigger('click', { detail: 1 });
    await flushPromises();
    expect(okDeps.posts).toEqual([{ path: '/shutdown', method: 'POST' }]);
    expect(app.text()).toContain('The daemon is stopped.');
    expect(okBus.stopped.count).toBe(1);

    for (const outcome of [
      async (): Promise<HubAnswer> =>
        Promise.resolve({ kind: 'refused', status: 500, error: null }),
      async (): Promise<HubAnswer> => Promise.reject(new Error('fetch failed')),
    ]) {
      const bus = fakeBus();
      const failing = mount(App, { props: { bus, deps: fakeDeps('', outcome) } });
      await flushPromises();
      const button = failing.find('header .ml-auto button');
      await button.trigger('click');
      vi.advanceTimersByTime(400);
      await button.trigger('click');
      await flushPromises();
      expect(failing.find('[role="alert"]').exists()).toBe(true);
      expect(failing.find('header').exists()).toBe(true);
      expect(bus.stopped.count).toBe(0);
    }
  });
});

describe('the stopped page', () => {
  const stoppedPage = async () => {
    const up = { on: true };
    const deps = fakeDeps('', async () =>
      Promise.resolve({ kind: 'ok', status: 200, body: { ok: true } }),
    );
    const read: HubDeps['read'] = async (path, schema, init) =>
      up.on ? deps.read(path, schema, init) : Promise.resolve({ kind: 'down', cause: 'off' });
    const app = mount(App, { props: { bus: fakeBus(), deps: { ...deps, read } } });
    await flushPromises();
    const button = app.get('header .ml-auto button');
    await button.trigger('click');
    vi.advanceTimersByTime(400);
    await button.trigger('click');
    await flushPromises();
    const reload = vi.spyOn(window.location, 'reload').mockImplementation(() => undefined);
    return { app, up, reload };
  };

  it('comes back by itself once a daemon answers again, not while the old one is still closing', async () => {
    const { app, up, reload } = await stoppedPage();
    await vi.advanceTimersByTimeAsync(2000);
    expect(reload).not.toHaveBeenCalled();
    up.on = false;
    await vi.advanceTimersByTimeAsync(20_000);
    expect(reload).not.toHaveBeenCalled();
    up.on = true;
    await vi.advanceTimersByTimeAsync(2000);
    expect(reload).toHaveBeenCalledTimes(1);
    app.unmount();
    reload.mockRestore();
  });

  it('its Retry asks at once', async () => {
    const { app, up, reload } = await stoppedPage();
    up.on = false;
    const retry = () => app.findAll('button').find((b) => b.text() === 'Retry');
    await retry()?.trigger('click');
    await flushPromises();
    expect(reload).not.toHaveBeenCalled();
    up.on = true;
    await retry()?.trigger('click');
    await flushPromises();
    expect(reload).toHaveBeenCalledTimes(1);
    app.unmount();
    reload.mockRestore();
  });
});
