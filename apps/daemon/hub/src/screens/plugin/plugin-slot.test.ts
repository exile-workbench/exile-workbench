// @layer unit. S48 R31, R32 / AC27: a ready plugin's view in the slot of a built-in screen: mounted with its view, left once, nothing late in a later screen, and the screen's own note without one.
// @vitest-environment happy-dom
import type { HubGame } from '@exile-workbench/contracts';
import type { PluginRow, PluginsAnswer } from '@exile-workbench/contracts/plugins';
import { mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeDaemon, ok, type Reply } from '../../hub-daemon.testing.ts';
import { HUB_DEPS } from '../../shell/deps.ts';
import type { RegisteredScreen } from '../../shell/nav.ts';
import { PAGE_LOADER, type HubApi, type PageLoader } from './plugin-host.ts';
import PluginSlotHost from './PluginSlotHost.vue';

const pageOf = (name: string): string => `/hub/plugins/${name}/0123456789ab/meta.js`;

const rowOf = (
  name: string,
  slots: PluginRow['slots'],
  over: Partial<PluginRow> = {},
): PluginRow => ({
  ...{ name, version: '1.0.0', api: 1, state: 'ready', error: null, notice: null },
  ...{ hub: null, overlay: null, dataDir: `C:\\data\\plugin-data\\${name}`, writes: 0 },
  ...(slots === undefined ? {} : { slots }),
  ...over,
});

const fills = (name: string, game: HubGame, takenBy: string | null = null) =>
  ({ slot: 'market.meta', game, page: pageOf(name), takenBy }) as const;

const answer = (...plugins: readonly PluginRow[]): PluginsAnswer => ({
  ok: true,
  plugins,
  dataDir: 'C:\\data',
});

const META = {
  ...{ id: 'meta', section: 'market', title: 'Meta', module: 'ninja', games: ['poe1', 'poe2'] },
  noData: { poe1: 'this page is not built yet', poe2: 'this page is not built yet' },
} as const satisfies RegisteredScreen;
const NOTE = {
  poe1: 'no PoE1 data: this page is not built yet',
  poe2: 'no PoE2 data: this page is not built yet',
} as const;

// Settles pending promises on the fake clock (the unit layer refuses the real timers).
const settle = async (): Promise<void> => {
  await vi.advanceTimersByTimeAsync(0);
};

/** A page that writes its game and records what it got and when it was left. */
const recordingPage = () => {
  const views: unknown[] = [];
  const apis: HubApi[] = [];
  const left: string[] = [];
  const page = {
    default: (element: HTMLElement, api: HubApi, view: { readonly game: string }) => {
      element.append(`view of ${view.game}`);
      views.push(view);
      apis.push(api);
      return () => {
        left.push(view.game);
      };
    },
  };
  return { views, apis, left, page };
};

type Opened = {
  readonly reply: () => Reply | { readonly late: Promise<Reply> };
  readonly load: PageLoader;
};

const open = async ({ reply, load }: Opened, screen: RegisteredScreen = META) => {
  const daemon = fakeDaemon(async () => {
    const given = reply();
    return 'late' in given ? given.late : given;
  });
  const wrapper = mount(PluginSlotHost, {
    props: { screen, game: 'poe2', query: { tab: 'gear' }, loaders: {} },
    global: { provide: { [HUB_DEPS]: daemon.deps, [PAGE_LOADER]: load } },
  });
  await settle();
  return { wrapper, daemon };
};

describe('a slot of a built-in screen', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("mounts the filling plugin's page with the slot, the game and the query, and leaves it once on a game switch", async () => {
    const { views, apis, left, page } = recordingPage();
    const urls: string[] = [];
    const { wrapper } = await open({
      reply: () => ok(answer(rowOf('demo', [fills('demo', 'poe2')]))),
      load: async (url) => {
        urls.push(url);
        return Promise.resolve(page);
      },
    });

    expect(wrapper.text()).toBe('view of poe2');
    expect(urls).toEqual([pageOf('demo')]);
    expect(views).toEqual([{ slot: 'market.meta', game: 'poe2', query: { tab: 'gear' } }]);
    await expect(apis[0]?.fetch('/v1/status')).rejects.toThrow(/under \/hub\/data\/plugin-demo\//u);

    await wrapper.setProps({ game: 'poe1' });
    await settle();
    expect(wrapper.text()).toBe(NOTE.poe1);
    expect(left).toEqual(['poe2']);

    await wrapper.setProps({ game: 'poe2' });
    await settle();
    expect(wrapper.text()).toBe('view of poe2');
    wrapper.unmount();
    await settle();
    expect(left).toEqual(['poe2', 'poe2']);
  });

  it('mounts anew on a changed query, and not on a render with an equal one', async () => {
    const { views, left, page } = recordingPage();
    const { wrapper } = await open({
      reply: () => ok(answer(rowOf('demo', [fills('demo', 'poe2')]))),
      load: async () => Promise.resolve(page),
    });

    await wrapper.setProps({ query: { tab: 'gear' } });
    await settle();
    expect([views.length, left.length]).toEqual([1, 0]);
    await wrapper.setProps({ query: { tab: 'tree' } });
    await settle();
    expect(views.at(-1)).toMatchObject({ query: { tab: 'tree' } });
    expect([views.length, left.length]).toEqual([2, 1]);
    expect(wrapper.text()).toBe('view of poe2');
  });

  it("paints the screen's own note with no plugin, one without slots, one that is off, one that lost the slot or whose files were refused, and when the list cannot be read", async () => {
    const load: PageLoader = async () => Promise.reject(new Error('nothing to load'));
    const refused = { ...fills('demo', 'poe2'), page: null };
    const replies: readonly Reply[] = [
      ok(answer()),
      ok(answer(rowOf('demo', undefined))),
      ok(answer(rowOf('demo', [fills('demo', 'poe2')], { state: 'off', error: 'not enabled' }))),
      ok(answer(rowOf('demo', [fills('demo', 'poe2', 'another')]))),
      ok(answer(rowOf('demo', [refused]))),
      { kind: 'down', cause: 'connection refused' },
    ];
    for (const reply of replies) {
      const { wrapper } = await open({ reply: () => reply, load });
      expect(wrapper.text()).toBe(NOTE.poe2);
      wrapper.unmount();
    }
  });

  it('reads no plugin list for a screen that has no slot', async () => {
    const { wrapper, daemon } = await open(
      { reply: () => ok(answer()), load: async () => Promise.resolve({}) },
      { ...META, id: 'item', title: 'Item' },
    );
    expect(wrapper.text()).toBe(NOTE.poe2);
    expect(daemon.paths).toEqual([]);
  });

  it('a throwing mount shows its line in the screen, and a throwing leave function changes nothing', async () => {
    const reply = (): Reply => ok(answer(rowOf('demo', [fills('demo', 'poe2')])));
    const broken = await open({
      reply,
      load: async () =>
        Promise.resolve({
          default: () => {
            throw new Error('the view broke');
          },
        }),
    });
    expect(broken.wrapper.get('[role="alert"]').text()).toBe(
      "This plugin's page failed: the view broke",
    );

    const leaving = await open({
      reply,
      load: async () =>
        Promise.resolve({
          default: () => () => {
            throw new Error('the leave broke');
          },
        }),
    });
    await leaving.wrapper.setProps({ game: 'poe1' });
    await settle();
    expect(leaving.wrapper.text()).toBe(NOTE.poe1);
  });

  it("a view's listeners go with it: those of a mount that threw, and none is added once it was left", async () => {
    const heard: string[] = [];
    const apis: HubApi[] = [];
    const page = {
      default: (_element: HTMLElement, api: HubApi) => {
        apis.push(api);
        api.subscribe('plugin.demo.tick', () => {
          heard.push('mount');
        });
        throw new Error('the view broke');
      },
    };
    const { wrapper, daemon } = await open({
      reply: () => ok(answer(rowOf('demo', [fills('demo', 'poe2')]))),
      load: async () => Promise.resolve(page),
    });
    daemon.emit('plugin.demo.tick', {});
    expect(heard).toEqual(['mount']);

    await wrapper.setProps({ game: 'poe1' });
    apis[0]?.subscribe('plugin.demo.tick', () => {
      heard.push('late');
    });
    daemon.emit('plugin.demo.tick', {});
    expect(heard).toEqual(['mount']);
  });

  it('an older list that arrives late never takes the place of a newer one, and still counts when the newer read failed', async () => {
    const { page } = recordingPage();
    const filled = ok(answer(rowOf('demo', [fills('demo', 'poe2')])));
    const down: Reply = { kind: 'down', cause: 'connection refused' };
    const cases = [
      [ok(answer()), NOTE.poe2],
      [down, 'view of poe2'],
    ] as const;
    for (const [newer, shown] of cases) {
      const first = Promise.withResolvers<Reply>();
      const replies = [{ late: first.promise }, newer];
      const { wrapper, daemon } = await open({
        reply: () => replies.shift() ?? down,
        load: async () => Promise.resolve(page),
      });
      daemon.resync();
      await settle();
      first.resolve(filled);
      await settle();
      expect(wrapper.text()).toBe(shown);
      wrapper.unmount();
    }
  });

  it('a switch while the import or the mount runs leaves nothing behind: a late import is not mounted, a late mount is left at once', async () => {
    const { views, page } = recordingPage();
    const imported = Promise.withResolvers<unknown>();
    const reply = (): Reply => ok(answer(rowOf('demo', [fills('demo', 'poe2')])));
    const slowImport = await open({ reply, load: async () => imported.promise });
    await slowImport.wrapper.setProps({ game: 'poe1' });
    imported.resolve(page);
    await settle();
    expect(views).toEqual([]);
    expect(slowImport.wrapper.text()).toBe(NOTE.poe1);

    const left: string[] = [];
    const mounted = Promise.withResolvers<() => void>();
    const slowMount = await open({
      reply,
      load: async () => Promise.resolve({ default: async () => mounted.promise }),
    });
    await slowMount.wrapper.setProps({ game: 'poe1' });
    await settle();
    mounted.resolve(() => {
      left.push('left');
    });
    await settle();
    expect(left).toEqual(['left']);
    expect(slowMount.wrapper.text()).toBe(NOTE.poe1);
  });

  it('a reconnect re-reads the list: an unchanged page stays mounted, a new page URL mounts anew, a plugin that left gives the note back', async () => {
    const { views, left, page } = recordingPage();
    const now = { plugins: [rowOf('demo', [fills('demo', 'poe2')])] };
    const { wrapper, daemon } = await open({
      reply: () => ok(answer(...now.plugins)),
      load: async () => Promise.resolve(page),
    });

    daemon.resync();
    await settle();
    expect([views.length, left.length]).toEqual([1, 0]);

    const moved = pageOf('demo').replace('0123456789ab', 'ba9876543210');
    now.plugins = [rowOf('demo', [{ ...fills('demo', 'poe2'), page: moved }])];
    daemon.resync();
    await settle();
    expect([views.length, left.length]).toEqual([2, 1]);

    now.plugins = [];
    daemon.resync();
    await settle();
    expect(wrapper.text()).toBe(NOTE.poe2);
    expect(left).toHaveLength(2);
  });
});
