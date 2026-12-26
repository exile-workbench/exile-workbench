// @layer unit. S48 R12, R21 / AC8 (Hub half): the Plugins screen shows the trust text before an Enable writes the section, offers the restart after a write, and clears a safe start.
// @vitest-environment happy-dom
import type { SettingsAnswer } from '@exile-workbench/contracts';
import type { PluginRow, PluginsAnswer, PluginsSettings } from '@exile-workbench/contracts/plugins';
import { mount, type VueWrapper } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeDaemon, ok } from '../../hub-daemon.testing.ts';
import { readErrorText } from '../../shell/api.ts';
import { HUB_DEPS, type HubDeps } from '../../shell/deps.ts';
import PluginsScreen from './PluginsScreen.vue';
import {
  pathParts,
  pluginsFolder,
  RESTART_TEXT,
  RESTARTING_TEXT,
  shortFolder,
  TRUST_TEXT,
  withEnabled,
} from './plugins-view.ts';

const NAME = 'sample-plugin';
const DOWN = { kind: 'down', cause: 'connection refused' } as const;
const AT = '2026-12-19T05:00:00.000Z';

const rows = (): PluginsAnswer => ({
  ok: true,
  plugins: [
    {
      name: NAME,
      version: '1.2.0',
      api: 1,
      state: 'off',
      error: 'safe start',
      notice: null,
      hub: null,
      overlay: null,
      dataDir: 'C:\\data\\plugin-data\\sample-plugin',
      writes: 0,
    },
  ],
  dataDir: 'C:\\data',
});

const settings = (section: PluginsSettings): SettingsAnswer => ({
  ok: true,
  sections: [{ name: 'plugins', schema: null, value: section, restartNeeded: true }],
});

type Fake = HubDeps & { readonly puts: unknown[] };

const fakeDeps = (section: PluginsSettings, plugins: PluginsAnswer = rows()): Fake => {
  const puts: unknown[] = [];
  const daemon = fakeDaemon((path, init) => {
    if (init.method === 'PUT') {
      puts.push(init.body);
      return ok({ ok: true, restartNeeded: true });
    }
    return ok(path === '/v1/plugins' ? plugins : settings(section));
  });
  return { ...daemon.deps, puts };
};

// Settles pending promises on the fake clock (the unit layer refuses the real timers).
const settle = async (): Promise<void> => {
  await vi.advanceTimersByTimeAsync(0);
};

const button = (wrapper: VueWrapper, text: string) => {
  const found = wrapper.findAll('button').find((b) => b.text() === text);
  if (found === undefined) {
    throw new Error(`no ${text} button`);
  }
  return found;
};

const OK_RESTART = { kind: 'ok', status: 200, body: { ok: true } } as const;

// The screen over a fake daemon whose section never changes; the restart goes through fetch, as the Stop button's
// POST /shutdown does, and answers `reply`.
const restartRig = (reply: typeof OK_RESTART | typeof DOWN) => {
  const section = { enabled: {}, safeStart: null, crashed: {} };
  const daemon = fakeDaemon((path, init) => {
    if (init.method === 'PUT') {
      return ok({ ok: true, restartNeeded: true });
    }
    return ok(path === '/v1/plugins' ? rows() : settings(section));
  });
  const restarts: string[] = [];
  const deps: HubDeps = {
    ...daemon.deps,
    fetch: async (path, init) => {
      restarts.push(`${init?.method ?? 'GET'} ${path}`);
      return Promise.resolve(reply);
    },
  };
  const wrapper = mount(PluginsScreen, {
    global: { provide: { [HUB_DEPS]: deps } },
    attachTo: document.body,
  });
  return { daemon, restarts, wrapper };
};

const hasRestart = (wrapper: VueWrapper): boolean =>
  wrapper.findAll('button').some((b) => b.text() === 'Restart');

// One Enable through the trust dialog: a write, so the restart is offered.
const enableOnce = async (wrapper: VueWrapper): Promise<void> => {
  await button(wrapper, 'Enable').trigger('click');
  await wrapper
    .findAll('dialog button')
    .find((b) => b.text() === 'Enable')
    ?.trigger('click');
  await settle();
};

describe('plugins screen', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('shows the trust text before an enable, offers the restart, and clears a safe start', async () => {
    const deps = fakeDeps({ enabled: {}, safeStart: { atUtc: AT }, crashed: {} });
    const wrapper = mount(PluginsScreen, {
      global: { provide: { [HUB_DEPS]: deps } },
      attachTo: document.body,
    });
    await settle();
    const dialog = wrapper.get('dialog');
    const shown = wrapper.get('td [title]');
    const folder = { text: shown.text(), title: shown.attributes('title') };
    const before = {
      open: dialog.attributes('open'),
      restart: wrapper.text().includes(RESTART_TEXT),
    };

    await button(wrapper, 'Enable').trigger('click');
    const asked = {
      open: dialog.element.hasAttribute('open'),
      text: dialog.text(),
      puts: deps.puts.length,
    };
    await wrapper
      .findAll('dialog button')
      .find((b) => b.text() === 'Enable')
      ?.trigger('click');
    await settle();
    await button(wrapper, 'Clear safe start').trigger('click');
    await settle();
    await button(wrapper, 'Disable').trigger('click');
    await settle();
    const after = wrapper.text();
    wrapper.unmount();

    expect(before).toEqual({ open: undefined, restart: false });
    expect(asked.open).toBe(true);
    expect(asked.puts).toBe(0);
    expect(asked.text).toContain(TRUST_TEXT);
    expect(asked.text).toContain(`Enable ${NAME}?`);
    expect(asked.text).toContain('1.2.0');
    expect(asked.text).toContain('plugin-data\\sample-plugin');
    expect(folder).toEqual({
      text: 'plugin-data\\sample-plugin',
      title: 'C:\\data\\plugin-data\\sample-plugin',
    });
    expect(deps.puts).toEqual([
      { enabled: { [NAME]: { version: '1.2.0' } }, safeStart: { atUtc: AT }, crashed: {} },
      { enabled: { [NAME]: { version: '1.2.0' } }, safeStart: null, crashed: {} },
      { enabled: {}, safeStart: null, crashed: {} },
    ]);
    expect(after).toContain(RESTART_TEXT);
    expect(after).not.toContain('Safe start');
  });

  it('says in the row which plugin took its view, and that the files of a view were refused; an off row says neither', async () => {
    const view = { slot: 'market.meta', game: 'poe2', page: null, takenBy: null } as const;
    const page = '/hub/plugins/sample-plugin/0123456789ab/meta.js';
    const rowWith = (name: string, over: Partial<PluginRow>): readonly PluginRow[] =>
      rows().plugins.map((row) => ({ ...row, name, state: 'ready', error: null, ...over }));
    const deps = fakeDeps(
      { enabled: {}, safeStart: null, crashed: {} },
      {
        ...rows(),
        plugins: [
          ...rowWith('demo-a', { slots: [{ ...view, page }] }),
          ...rowWith('demo-b', { slots: [{ ...view, page, takenBy: 'demo-a' }] }),
          ...rowWith('demo-c', { slots: [view] }),
          ...rowWith('demo-d', { state: 'off', error: 'not enabled', slots: [view] }),
        ],
      },
    );
    const wrapper = mount(PluginsScreen, { global: { provide: { [HUB_DEPS]: deps } } });
    await settle();
    const why = wrapper.findAll('tbody tr').map((row) => row.findAll('td')[2]?.text());
    wrapper.unmount();

    expect(why).toEqual([
      '',
      'Its Meta page for PoE2 is not shown: demo-a fills that screen.',
      'Its Meta page for PoE2 could not be served. The Logs screen says why.',
      'not enabled',
    ]);
  });

  it('a row whose version changed offers Confirm, which records the new version; an Enable clears a kept crash', async () => {
    const answer = rows();
    const changed = answer.plugins.map((row) => ({
      ...row,
      state: 'ready' as const,
      error: null,
      notice: 'version changed: 1.0.0 -> 1.2.0',
    }));
    const deps = fakeDeps(
      { enabled: { [NAME]: { version: '1.0.0' } }, safeStart: null, crashed: {} },
      { ...answer, plugins: changed },
    );
    const wrapper = mount(PluginsScreen, {
      global: { provide: { [HUB_DEPS]: deps } },
      attachTo: document.body,
    });
    await settle();

    await button(wrapper, 'Confirm').trigger('click');
    await settle();
    wrapper.unmount();
    const row = changed[0];

    expect(deps.puts).toEqual([
      { enabled: { [NAME]: { version: '1.2.0' } }, safeStart: null, crashed: {} },
    ]);
    expect(
      row === undefined
        ? null
        : withEnabled(
            {
              enabled: {},
              safeStart: null,
              crashed: { [NAME]: { atUtc: AT }, other: { atUtc: AT } },
            },
            row,
          ),
    ).toEqual({
      enabled: { [NAME]: { version: '1.2.0' } },
      safeStart: null,
      crashed: { other: { atUtc: AT } },
    });
  });

  it('no Restart is offered before a write; after one, Restart sends one POST /restart and the chip says the daemon restarts', async () => {
    const rig = restartRig(OK_RESTART);
    await settle();
    const before = hasRestart(rig.wrapper);
    await enableOnce(rig.wrapper);
    await button(rig.wrapper, 'Restart').trigger('click');
    await settle();
    const text = rig.wrapper.text();
    const after = hasRestart(rig.wrapper);
    rig.wrapper.unmount();

    expect(before).toBe(false);
    expect(rig.restarts).toEqual(['POST /restart']);
    expect(text).toContain(RESTARTING_TEXT);
    expect(after).toBe(false);
  });

  it('the reconnect after an asked restart re-reads the screen and clears both chips', async () => {
    const rig = restartRig(OK_RESTART);
    await settle();
    await enableOnce(rig.wrapper);
    await button(rig.wrapper, 'Restart').trigger('click');
    await settle();
    const reads = rig.daemon.paths.length;
    rig.daemon.resync();
    await settle();
    const text = rig.wrapper.text();
    const reread = rig.daemon.paths.length > reads;
    rig.wrapper.unmount();

    expect(reread).toBe(true);
    expect(text).not.toContain(RESTARTING_TEXT);
    expect(text).not.toContain(RESTART_TEXT);
  });

  it('a restart the daemon does not answer shows why and offers Restart again', async () => {
    const rig = restartRig(DOWN);
    await settle();
    await enableOnce(rig.wrapper);
    await button(rig.wrapper, 'Restart').trigger('click');
    await settle();
    const text = rig.wrapper.text();
    const offered = hasRestart(rig.wrapper);
    rig.wrapper.unmount();

    expect(offered).toBe(true);
    expect(text).toContain(RESTART_TEXT);
    expect(text).toContain(readErrorText(DOWN));
  });

  it('the data folder shows relative to the data root, a folder elsewhere in full; the empty state names the plugins folder', () => {
    expect(shortFolder('C:\\data', 'C:\\data\\plugin-data\\acme')).toBe('plugin-data\\acme');
    expect(shortFolder('C:\\data\\', 'c:\\DATA\\plugin-data\\acme')).toBe('plugin-data\\acme');
    expect(shortFolder('C:\\data', 'D:\\other\\acme')).toBe('D:\\other\\acme');
    expect(pluginsFolder('C:\\data\\')).toBe('C:\\data\\plugins');
    expect(pluginsFolder(null)).toBeNull();
    expect(pathParts('C:\\my-data\\plugins')).toEqual(['C:\\', 'my-data\\', 'plugins']);
  });
});
