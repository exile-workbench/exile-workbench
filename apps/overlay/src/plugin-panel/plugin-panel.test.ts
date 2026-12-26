// @layer unit. S48 D-S48-6, R14 / AC7 (renderer half): the ew-plugin-panel host lists the game's panels through main, mounts each module with its overlayApi and keeps a throwing module's error in its own box.
// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PluginPanel } from './index.ts';
import { importAgain, overlayApiOf, type OverlayApi, type PanelDeps } from './plugin-panel.ts';

const HASH_A = 'aaaaaaaaaaaa';
const HASH_B = 'bbbbbbbbbbbb';
const FAILED = 'This panel could not be opened: check the item again, or restart Exile Workbench.';
const LIST = {
  ok: true,
  panels: [
    { name: 'acme', title: 'Acme', panel: { file: 'panel.js', hash: HASH_A }, assets: [] },
    { name: 'broken', title: 'Broken', panel: { file: 'panel.js', hash: HASH_B }, assets: [] },
  ],
} as const;

const ONE = { ok: true, panels: [LIST.panels[0]] } as const;
const ACME_MODULE = {
  default: (element: HTMLElement) => {
    element.append('acme drawn');
  },
} as const;
const ACME = { [`/ew/plugins/acme/${HASH_A}/panel.js`]: ACME_MODULE } as const;

type Call = { readonly path: string; readonly method: string; readonly body: string | null };

/** Main's origin as the host sees it: `/ew/plugins` answers `list`, every other call answers `{}` and is recorded. */
const depsOf = (
  modules: Readonly<Record<string, unknown>>,
  list: { readonly ok: boolean } | (() => object | undefined) = LIST,
) => {
  const calls: Call[] = [];
  const imported: string[] = [];
  const ready = new Set<() => void>();
  const listNow = (): object | undefined => ('ok' in list ? list : list());
  const deps: PanelDeps = {
    fetch: async (path, init) => {
      calls.push({ path, method: init.method, body: init.body ?? null });
      const body = JSON.stringify(path.startsWith('/ew/plugins?') ? listNow() : {});
      return Promise.resolve({ status: 200, text: async () => Promise.resolve(body) });
    },
    importModule: async (url) => {
      imported.push(url);
      return url in modules
        ? Promise.resolve(modules[url])
        : Promise.reject(new Error(`no ${url}`));
    },
    timeout: () => new AbortController().signal,
    onDaemonReady: (listener) => {
      ready.add(listener);
      return () => {
        ready.delete(listener);
      };
    },
  };
  const daemonReady = (): void => {
    for (const listener of [...ready]) {
      listener();
    }
  };
  return { deps, calls, imported, ready, daemonReady };
};

// Vue's dev build arms a devtools timer on its first createApp: fake time keeps the unit layer free of real timers.
beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

/** Acme's module, its `mount` answering a function that writes `left` once the panel is gone. */
const leaving = (left: string[], before: Promise<void> = Promise.resolve()) => ({
  default: async () => {
    await before;
    return () => {
      left.push('left');
    };
  },
});

describe('plugin panel host', () => {
  it("mounts a module and shows a throwing module's error in its panel only", async () => {
    const handed: OverlayApi[] = [];
    const world = depsOf({
      [`/ew/plugins/acme/${HASH_A}/panel.js`]: {
        default: (element: HTMLElement, api: OverlayApi) => {
          handed.push(api);
          element.append('acme drawn');
        },
      },
      [`/ew/plugins/broken/${HASH_B}/panel.js`]: {
        default: () => {
          throw new Error('kaput');
        },
      },
    });

    const host = mount(PluginPanel, { props: { game: 'poe2', deps: world.deps } });
    await vi.runAllTimersAsync();
    const boxes = host.findAll('.ew-plugin-panel');

    expect(world.calls[0]).toEqual({ path: '/ew/plugins?game=poe2', method: 'GET', body: null });
    expect(world.imported).toEqual([
      `/ew/plugins/acme/${HASH_A}/panel.js`,
      `/ew/plugins/broken/${HASH_B}/panel.js`,
    ]);
    expect(boxes.map((box) => box.get('.ew-plugin-panel-title').text())).toEqual([
      'Acme',
      'Broken',
    ]);
    expect(boxes[0]?.get('.ew-plugin-panel-body').text()).toBe('acme drawn');
    expect(boxes[0]?.find('.ew-plugin-panel-error').exists()).toBe(false);
    expect(boxes[1]?.findAll('[role="alert"] p').map((line) => line.text())).toEqual([
      FAILED,
      'kaput',
    ]);
    expect(boxes[1]?.get('.ew-plugin-panel-detail').classes()).toContain('select-text');
    expect(host.get('.ew-plugin-panels').classes()).toContain('ew-ui');
    expect(boxes[0]?.classes()).toEqual(expect.arrayContaining(['bg-card', 'border-border']));
    expect(handed.map((api) => api.game())).toEqual(['poe2']);
  });

  it('shows a module with no default mount as failed and draws nothing when the list fails', async () => {
    const world = depsOf({ [`/ew/plugins/acme/${HASH_A}/panel.js`]: { mount: () => undefined } });
    const host = mount(PluginPanel, { props: { game: 'poe2', deps: world.deps } });
    const empty = depsOf({}, { ok: false });
    const none = mount(PluginPanel, { props: { game: 'poe1', deps: empty.deps } });
    await vi.runAllTimersAsync();

    expect(host.findAll('.ew-plugin-panel-detail').map((line) => line.text())).toEqual([
      'the module has no default mount function',
      `no /ew/plugins/broken/${HASH_B}/panel.js`,
    ]);
    expect(none.findAll('.ew-plugin-panel')).toHaveLength(0);
    expect(empty.imported).toEqual([]);
  });

  it('reads the list again on a new item only after a failed read, and draws what it then finds', async () => {
    const lists: object[] = [{ ok: false }, ONE, ONE];
    const world = depsOf(ACME, () => lists.shift());
    const host = mount(PluginPanel, { props: { game: 'poe2', item: {}, deps: world.deps } });
    await vi.runAllTimersAsync();
    expect(host.find('.ew-plugin-panel').exists()).toBe(false);

    await host.setProps({ item: {} });
    await vi.runAllTimersAsync();
    expect(host.get('.ew-plugin-panel-body').text()).toBe('acme drawn');

    await host.setProps({ item: {} });
    await vi.runAllTimersAsync();
    expect(world.calls).toHaveLength(2);
  });

  it('reads the list again when the daemon connects anew: a plugin enabled later shows, a drawn panel is not drawn twice, a disabled one goes, and an unmounted host listens no more', async () => {
    const lists: object[] = [
      { ok: true, panels: [] },
      ONE,
      ONE,
      { ok: false },
      { ok: true, panels: [] },
    ];
    const world = depsOf(ACME, () => lists.shift());
    const host = mount(PluginPanel, { props: { game: 'poe2', item: {}, deps: world.deps } });
    await vi.runAllTimersAsync();
    const shown = async (): Promise<string[]> => {
      world.daemonReady();
      await vi.runAllTimersAsync();
      return host.findAll('.ew-plugin-panel-body').map((body) => body.text());
    };

    await expect(shown()).resolves.toEqual(['acme drawn']);
    await expect(shown()).resolves.toEqual(['acme drawn']);
    expect(world.imported).toHaveLength(1);
    // A failed read keeps what is drawn.
    await expect(shown()).resolves.toEqual(['acme drawn']);
    await expect(shown()).resolves.toEqual([]);
    host.unmount();
    expect(world.ready.size).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('asks a panel that failed for a new address on every further try: a browser keeps a failed import by its URL', async () => {
    const world = depsOf({ [`/ew/plugins/acme/${HASH_A}/panel.js?try=2`]: ACME_MODULE }, ONE);
    const deps = { ...world.deps, importModule: importAgain(world.deps.importModule) };
    const host = mount(PluginPanel, { props: { game: 'poe2', item: {}, deps } });
    await vi.runAllTimersAsync();
    for (const item of [{}, {}, {}]) {
      await host.setProps({ item });
      await vi.runAllTimersAsync();
    }

    expect(world.imported).toEqual(
      ['', '?try=1', '?try=2'].map((query) => `/ew/plugins/acme/${HASH_A}/panel.js${query}`),
    );
    expect(host.get('.ew-plugin-panel-body').text()).toBe('acme drawn');
  });

  it("calls the function a panel's mount answered once its panel goes: off the list, replaced by a new build, with the host, or gone before the mount ended", async () => {
    const left: string[] = [];
    const url = (hash: string): string => `/ew/plugins/acme/${hash}/panel.js`;
    const built = (hash: string) => ({
      ok: true,
      panels: [{ ...LIST.panels[0], panel: { file: 'panel.js', hash } }],
    });
    const late = Promise.withResolvers<undefined>();
    const lists: object[] = [ONE, built(HASH_B), { ok: true, panels: [] }, ONE];
    const world = depsOf(
      { [url(HASH_A)]: leaving(left), [url(HASH_B)]: leaving(left, late.promise) },
      () => lists.shift(),
    );
    const host = mount(PluginPanel, { props: { game: 'poe2', item: {}, deps: world.deps } });
    const next = async (): Promise<number> => {
      world.daemonReady();
      await vi.runAllTimersAsync();
      return left.length;
    };
    await vi.runAllTimersAsync();
    expect(left).toEqual([]);

    await expect(next()).resolves.toBe(1);
    // The second build leaves while its mount still runs: called as soon as the mount answers.
    await expect(next()).resolves.toBe(1);
    late.resolve(undefined);
    await vi.runAllTimersAsync();
    expect(left).toHaveLength(2);
    await expect(next()).resolves.toBe(2);
    host.unmount();
    await vi.runAllTimersAsync();
    expect(left).toHaveLength(3);
  });

  it("binds fetch to the plugin's api prefix and opens https only, through main", async () => {
    const world = depsOf({});
    const api = overlayApiOf('acme', 'poe1', world.deps);

    await api.fetch('/rows?league=Standard', { method: 'GET' });
    const opened = await api.openExternal('https://example.invalid/a');
    const refused = await Promise.all(
      ['javascript:alert(1)', 'file:///C:/x', 'not a url'].map(async (url) =>
        api.openExternal(url),
      ),
    );

    expect(world.calls).toEqual([
      { path: '/ew/plugins/acme/api/rows?league=Standard', method: 'GET', body: null },
      {
        path: '/ew/plugins/acme/open',
        method: 'POST',
        body: '{"url":"https://example.invalid/a"}',
      },
    ]);
    expect([opened, ...refused]).toEqual([true, false, false, false]);
    expect(Object.keys(api)).toEqual(['fetch', 'openExternal', 'game']);
  });
});
