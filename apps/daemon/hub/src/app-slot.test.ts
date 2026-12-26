// @layer unit. S48 R31 / AC27, S14 R21: the mounted shell puts the view of a plugin in place of the Meta screen's note, and its menu names a page that is not built only where such a view stands in for it.
// @vitest-environment happy-dom
import type { HubScreensAnswer } from '@exile-workbench/contracts';
import type { PluginsAnswer } from '@exile-workbench/contracts/plugins';
import { mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from './App.vue';
import { fakeBus, fakeDaemon, ok, statusOf } from './hub-daemon.testing.ts';
import { PAGE_LOADER } from './screens/plugin/plugin-host.ts';

const PAGE = '/hub/plugins/demo/0123456789ab/meta.js';
const NOT_BUILT = 'this page is not built yet';

const screens = (): HubScreensAnswer => ({
  ok: true,
  screens: [
    {
      ...{ id: 'dust', section: 'market', title: 'Built', module: 'ninja' },
      ...{ games: ['poe1', 'poe2'], noData: {} },
    },
    {
      ...{ id: 'item', section: 'market', title: 'Item', module: 'ninja' },
      ...{ games: ['poe1'], noData: { poe1: NOT_BUILT } },
    },
    {
      ...{ id: 'meta', section: 'market', title: 'Meta', module: 'ninja' },
      ...{ games: ['poe1', 'poe2'], noData: { poe1: NOT_BUILT, poe2: NOT_BUILT } },
    },
  ],
});

const demo = (): PluginsAnswer['plugins'] => [
  {
    ...{ name: 'demo', version: '1.0.0', api: 1, state: 'ready', error: null, notice: null },
    ...{ hub: null, overlay: null, dataDir: 'C:\\data\\plugin-data\\demo', writes: 0 },
    slots: [{ slot: 'market.meta', game: 'poe2', page: PAGE, takenBy: null }],
  },
];

const open = (plugins: PluginsAnswer['plugins']) => {
  const { deps } = fakeDaemon((path) => {
    const answers: Readonly<Record<string, unknown>> = {
      '/hub/screens': screens(),
      '/v1/plugins': { ok: true, plugins, dataDir: 'C:\\data' },
    };
    return ok(answers[path] ?? statusOf({}));
  });
  const page = {
    default: (element: HTMLElement) => {
      element.append('the demo view');
    },
  };
  return mount(App, {
    props: { bus: fakeBus(), deps },
    global: { provide: { [PAGE_LOADER]: async () => Promise.resolve(page) } },
  });
};

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
});
afterEach(() => {
  vi.useRealTimers();
  window.location.hash = '';
});

describe('App with a filled slot', () => {
  it("opens Meta on the plugin's view", async () => {
    window.location.hash = '#/market/meta?game=poe2';
    const app = open(demo());
    await vi.advanceTimersByTimeAsync(0);

    expect(app.get('section.min-w-0').text()).toBe('the demo view');
    app.unmount();
  });
});

describe('the menu', () => {
  it.each([
    { game: 'poe2', by: 'a plugin that fills Meta', plugins: demo(), names: ['Built', 'Meta'] },
    { game: 'poe2', by: 'no plugin', plugins: [], names: ['Built'] },
    { game: 'poe1', by: "a plugin of the other game's Meta", plugins: demo(), names: ['Built'] },
  ])('of $game with $by names $names', async ({ game, plugins, names }) => {
    // A page that is not built mounts nothing here.
    window.location.hash = `#/market/item?game=${game}`;
    const app = open(plugins);
    await vi.advanceTimersByTimeAsync(0);

    expect(app.findAll('nav a').map((link) => link.text())).toEqual(names);
    app.unmount();
  });
});
