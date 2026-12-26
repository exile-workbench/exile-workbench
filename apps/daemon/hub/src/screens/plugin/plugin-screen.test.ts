// @layer unit. S48 R13, D-S48-5 / AC6 (Hub half): the plugin screen imports the page from the hashed URL GET /v1/plugins names, mounts it with a hubApi held to the plugin's prefix and bus kinds, and a throwing page shows its line in its screen only.
// @vitest-environment happy-dom
import type { PluginsAnswer } from '@exile-workbench/contracts/plugins';
import { mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeDaemon, ok, type Reply } from '../../hub-daemon.testing.ts';
import { HUB_DEPS, type HubDeps } from '../../shell/deps.ts';
import { PAGE_LOADER, type HubApi, type PageLoader } from './plugin-host.ts';
import PluginScreen from './PluginScreen.vue';

const NAME = 'sample-plugin';
const PAGE = '/hub/plugins/sample-plugin/0123456789ab/page.js';

const answer = (): PluginsAnswer => ({
  ok: true,
  plugins: [
    {
      name: NAME,
      version: '1.0.0',
      api: 1,
      state: 'ready',
      error: null,
      notice: null,
      hub: { title: 'Sample', section: 'run', page: PAGE },
      overlay: null,
      dataDir: 'C:\\data\\plugin-data\\sample-plugin',
      writes: 0,
    },
  ],
  dataDir: 'C:\\data',
});

type Fake = HubDeps & { readonly fetched: string[]; readonly kinds: string[] };

const fakeDeps = (): Fake => {
  const fetched: string[] = [];
  const kinds: string[] = [];
  return {
    ...fakeDaemon(() => ok(answer())).deps,
    fetch: async (path) => {
      fetched.push(path);
      return Promise.resolve({ kind: 'ok', status: 200, body: {} });
    },
    on: (kind) => {
      kinds.push(kind);
      return () => undefined;
    },
    fetched,
    kinds,
  };
};

// Settles pending promises on the fake clock (the unit layer refuses the real timers).
const settle = async (): Promise<void> => {
  await vi.advanceTimersByTimeAsync(0);
};

const placed = (deps: HubDeps, load: PageLoader) =>
  mount(PluginScreen, {
    props: { name: NAME, game: 'poe2', query: {} },
    global: { provide: { [HUB_DEPS]: deps, [PAGE_LOADER]: load } },
  });

const mountWith = async (deps: Fake, load: PageLoader) => {
  const wrapper = placed(deps, load);
  await settle();
  return wrapper;
};

describe('plugin screen', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("mounts the page from its hashed URL and shows a throwing page's error in its screen only", async () => {
    const urls: string[] = [];
    const apis: HubApi[] = [];
    const deps = fakeDeps();
    const good: PageLoader = async (url) => {
      urls.push(url);
      return Promise.resolve({
        default: (element: HTMLElement, api: HubApi) => {
          element.append('page mounted');
          apis.push(api);
        },
      });
    };
    const throwing: PageLoader = async () =>
      Promise.resolve({
        default: () => {
          throw new Error('the page broke');
        },
      });

    const mounted = await mountWith(deps, good);
    const api = apis[0];
    await api?.fetch('rows?x=1');
    // A path out of the prefix is refused before any call.
    await expect(api?.fetch('../../../v1/status')).rejects.toThrow(
      /under \/hub\/data\/plugin-sample-plugin\//u,
    );
    const subscribe = (kind: string) => () => api?.subscribe(kind, () => undefined);
    subscribe('plugin.sample-plugin.tick')();
    const failed = await mountWith(fakeDeps(), throwing);

    expect(urls).toEqual([PAGE]);
    expect(mounted.text()).toBe('page mounted');
    expect(deps.fetched).toEqual(['/hub/data/plugin-sample-plugin/rows?x=1']);
    expect(subscribe('settings.changed')).toThrow(/plugin\.sample-plugin\./u);
    expect(deps.kinds).toEqual(['plugin.sample-plugin.tick']);
    expect(failed.get('[role="alert"]').text()).toBe("This plugin's page failed: the page broke");
    expect(failed.find('section').exists()).toBe(true);
  });

  const DOWN: Reply = { kind: 'down', cause: 'connection refused' };
  const goodPage = {
    default: (element: HTMLElement) => {
      element.append('page mounted');
    },
  };
  const mounting: PageLoader = async () => Promise.resolve(goodPage);
  const opened = async (reply: (path: string) => Reply, load: PageLoader) => {
    const { deps, resync } = fakeDaemon(reply);
    const wrapper = placed(deps, load);
    await settle();
    const retry = async (): Promise<void> => {
      await wrapper
        .findAll('button')
        .find((b) => b.text() === 'Retry')
        ?.trigger('click');
      await settle();
    };
    return { wrapper, resync, retry };
  };

  it('a page opened while the daemon is down says so, and opens by itself when the daemon is back', async () => {
    const now: { reply: Reply } = { reply: DOWN };
    const { wrapper, resync, retry } = await opened(() => now.reply, mounting);
    expect(wrapper.text()).toContain('The daemon does not answer');
    expect(wrapper.text()).not.toContain('failed');
    await retry();
    expect(wrapper.text()).toContain('The daemon does not answer');
    now.reply = ok(answer());
    resync();
    await settle();
    expect(wrapper.text()).toBe('page mounted');
    resync();
    await settle();
    expect(wrapper.text()).toBe('page mounted');
  });

  it('an import that fails because the daemon went away is no fault of the plugin', async () => {
    const up = { on: false };
    const { wrapper, resync } = await opened(
      (path) => (path === '/status' && !up.on ? DOWN : ok(answer())),
      async () =>
        up.on ? Promise.resolve(goodPage) : Promise.reject(new TypeError('Failed to fetch')),
    );
    expect(wrapper.text()).toContain('The daemon does not answer');
    expect(wrapper.text()).not.toContain('failed');
    up.on = true;
    resync();
    await settle();
    expect(wrapper.text()).toBe('page mounted');
  });

  it('a daemon that is back before the plugin is ready: the line has Retry, and the next hello opens the page', async () => {
    const now: { body: PluginsAnswer } = { body: { ...answer(), plugins: [] } };
    const { wrapper, resync, retry } = await opened(() => ok(now.body), mounting);
    expect(wrapper.text()).toContain('the daemon serves no page for it');
    await retry();
    expect(wrapper.text()).toContain('the daemon serves no page for it');
    now.body = answer();
    resync();
    await settle();
    expect(wrapper.text()).toBe('page mounted');
  });

  it('a page that fails has Retry, which mounts it into an empty place and ends the listeners of the try before', async () => {
    const heard: string[] = [];
    const tries = { count: 0 };
    const { deps, emit } = fakeDaemon(() => ok(answer()));
    const load: PageLoader = async () =>
      Promise.resolve({
        default: (element: HTMLElement, api: HubApi) => {
          tries.count += 1;
          const name = `try ${String(tries.count)}`;
          element.append(name);
          api.subscribe('plugin.sample-plugin.tick', () => {
            heard.push(name);
          });
          if (tries.count === 1) {
            throw new Error('the page broke');
          }
        },
      });
    const wrapper = placed(deps, load);
    await settle();
    expect(wrapper.text()).toContain("This plugin's page failed: the page broke");
    await wrapper.get('button').trigger('click');
    await settle();
    expect(wrapper.text()).toBe('try 2');
    emit('plugin.sample-plugin.tick', {});
    expect(heard).toEqual(['try 2']);
  });

  it('an import that failed while the daemon answers opens at the next hello', async () => {
    const tries = { count: 0 };
    const { wrapper, resync } = await opened(
      () => ok(answer()),
      async () => {
        tries.count += 1;
        return tries.count === 1
          ? Promise.reject(new TypeError('Failed to fetch'))
          : Promise.resolve(goodPage);
      },
    );
    expect(wrapper.text()).toContain("This plugin's page failed: Failed to fetch");
    resync();
    await settle();
    expect(wrapper.text()).toBe('page mounted');
  });

  it('a hello during the read that then fails is not lost', async () => {
    const first = Promise.withResolvers<Reply>();
    const replies = [first.promise];
    const { deps, resync } = fakeDaemon(async () => replies.shift() ?? ok(answer()));
    const wrapper = placed(deps, mounting);
    resync();
    first.resolve(DOWN);
    await settle();
    expect(wrapper.text()).toBe('page mounted');
  });

  it('the line of a failure goes once the next try mounts, though that mount is still at work', async () => {
    const tries = { count: 0 };
    const { wrapper, retry } = await opened(
      () => ok(answer()),
      async () =>
        Promise.resolve({
          default: async (element: HTMLElement) => {
            tries.count += 1;
            if (tries.count === 1) {
              throw new Error('the page broke');
            }
            element.append('page at work');
            return new Promise(() => undefined);
          },
        }),
    );
    expect(wrapper.text()).toContain('the page broke');
    await retry();
    expect(wrapper.text()).toBe('page at work');
  });

  it('once the screen is gone nothing is read', async () => {
    const first = Promise.withResolvers<Reply>();
    const { deps, paths, resync } = fakeDaemon(async () => first.promise);
    const asked = placed(deps, mounting);
    resync();
    asked.unmount();
    first.resolve(DOWN);
    await settle();
    expect(paths).toEqual(['/v1/plugins']);

    const imported = Promise.withResolvers<unknown>();
    const { deps: up, paths: read } = fakeDaemon(() => ok(answer()));
    const importing = placed(up, async () => imported.promise);
    await settle();
    importing.unmount();
    imported.reject(new TypeError('Failed to fetch'));
    await settle();
    expect(read).toEqual(['/v1/plugins']);
  });
});
