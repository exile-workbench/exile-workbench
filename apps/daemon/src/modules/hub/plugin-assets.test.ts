// @layer module. S48 R13, D-S48-5 / AC6 (daemon half): a ready plugin's Hub page and stylesheet served from a hashed URL on the Hub's origin without the token, its screen listed under its section, and a changed page moving the URL.
import { join } from 'node:path';
import { loopbackFetch } from '@exile-workbench/config/testing';
import { HubScreensAnswerSchema, parseJson } from '@exile-workbench/contracts';
import { PluginsAnswerSchema } from '@exile-workbench/contracts/plugins';
import type { PluginDefinition } from '@exile-workbench/plugin-api';
import { pino } from 'pino';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { localDaemons, type LocalDaemon } from '../../../test/local-daemon.ts';
import { createFsAdapter } from '../../adapters/fs.ts';
import { createServer } from '../../http/server.ts';
import { MODULES } from '../../modules.ts';
import { enabledFor, importerOf } from '../../start/plugins-daemon.testkit.ts';
import { manifestOf, plantFile, plantPluginFiles } from '../../start/plugins.testkit.ts';
import { readPluginAssets, registerPluginAssets } from './plugin-assets.ts';

// In-process daemon starts and stops over fresh stores, under gate load.
const TEST_TIMEOUT_MS = 40_000;
const NAME = 'sample-plugin';
const PORT = 17_865;
const PAGE = 'export const mount = (element) => { element.textContent = "one"; };\n';
const STYLE = '.sample { color: rgb(1, 2, 3); }\n';
const NO_HTTP = async (): Promise<Response> => Promise.reject(new Error('no network in tests'));

const HUB = { page: 'page.js', assets: ['page.css'], title: 'Sample', section: 'run' } as const;

const plant = async (dataDir: string, page: string): Promise<void> => {
  await plantPluginFiles(dataDir, NAME, {
    'plugin.json': JSON.stringify(manifestOf(NAME, { hub: HUB })),
    'page.js': page,
    'page.css': STYLE,
  });
};

const definition: PluginDefinition<unknown> = { name: NAME } as const;
const importModule = vi.fn(async () => Promise.resolve({ default: definition }));
// local-daemon's modules and the hub, whose GET /hub/screens lists the plugin's screen.
const USED: readonly string[] = [
  'presence',
  'status',
  'jobs',
  'bank',
  'trade',
  'settings',
  'lifecycle',
  'hub',
] as const;
const modules = MODULES.filter((m) => USED.includes(m.name));

const rowsOf = async (daemon: LocalDaemon) => {
  const { text } = await daemon.call('GET', '/v1/plugins');
  const parsed = parseJson(text, PluginsAnswerSchema, 'PluginsAnswer');
  if (!parsed.ok) {
    throw new Error('GET /v1/plugins is not the strict shape');
  }
  return parsed.value.plugins;
};

const screensOf = async (daemon: LocalDaemon) => {
  const { text } = await daemon.call('GET', '/hub/screens');
  const parsed = parseJson(text, HubScreensAnswerSchema, 'HubScreensAnswer');
  if (!parsed.ok) {
    throw new Error('GET /hub/screens is not the strict shape');
  }
  return parsed.value.screens.filter((s) => s.module.startsWith('plugin.'));
};

describe('plugin assets', () => {
  const daemons = localDaemons();
  afterEach(daemons.clean);

  it(
    'a changed page gets a new URL, CSS is served under style-src self',
    async () => {
      const dataDir = await daemons.folder({
        plugins: { enabled: { [NAME]: { version: '1.0.0' } } },
      });
      await plant(dataDir, PAGE);
      const first = await daemons.start({
        dataDir,
        http: NO_HTTP,
        plugins: { importModule },
        modules,
      });
      const [row] = await rowsOf(first);
      const page = row?.hub?.page ?? '';
      const served = await first.call('GET', page);
      // The browser imports the page without the token: the path is in the open set.
      const port = first.ctx.daemon.view().port;
      const bare = await loopbackFetch(port, page, { signal: AbortSignal.timeout(15_000) });
      const style = await first.call('GET', page.replace(/page\.js$/u, 'page.css'));
      const screens = await screensOf(first);
      const late = () => {
        first.ctx.hub.screen({
          id: 'late',
          section: 'run',
          title: 'Late',
          games: ['poe2'],
          noData: {},
        });
      };
      expect(await first.stop()).toBe(0);

      await plant(dataDir, PAGE.replace('one', 'two'));
      const second = await daemons.start({
        dataDir,
        http: NO_HTTP,
        plugins: { importModule },
        modules,
      });
      const [next] = await rowsOf(second);
      const old = await second.call('GET', page);
      expect(await second.stop()).toBe(0);

      expect(page).toMatch(/^\/hub\/plugins\/sample-plugin\/[0-9a-f]{12}\/page\.js$/u);
      expect(served).toEqual({ status: 200, text: PAGE });
      expect(bare.status).toBe(200);
      expect(bare.headers.get('content-type')).toBe('text/javascript; charset=utf-8');
      expect(style).toEqual({ status: 200, text: STYLE });
      expect(screens).toEqual([
        {
          id: NAME,
          section: 'run',
          title: 'Sample',
          games: ['poe1', 'poe2'],
          noData: {},
          module: `plugin.${NAME}`,
        },
      ]);
      // S14 R8: after the plugin step the root closed the list.
      expect(late).toThrow(/after the register loop/u);
      expect(next?.hub?.page).not.toBe(page);
      expect(old.status).toBe(404);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'a plugin with a view and no page of its own has the view and its stylesheet served without the token, its row names the URL, and no screen of it is listed',
    async () => {
      const dataDir = await daemons.folder({
        plugins: { enabled: { [NAME]: { version: '1.0.0' } } },
      });
      const slots = [
        { slot: 'market.meta', games: ['poe2'], page: 'meta.js', assets: ['meta.css'] },
      ];
      await plantPluginFiles(dataDir, NAME, {
        'plugin.json': JSON.stringify(manifestOf(NAME, { slots })),
        'meta.js': PAGE,
        'meta.css': STYLE,
      });
      const daemon = await daemons.start({
        dataDir,
        http: NO_HTTP,
        plugins: { importModule },
        modules,
      });
      const [row] = await rowsOf(daemon);
      const page = row?.slots?.[0]?.page ?? '';
      const port = daemon.ctx.daemon.view().port;
      const bare = async (path: string): Promise<string> => {
        const answer = await loopbackFetch(port, path, { signal: AbortSignal.timeout(15_000) });
        return `${String(answer.status)} ${await answer.text()}`;
      };
      const served = [await bare(page), await bare(page.replace(/meta\.js$/u, 'meta.css'))];
      const screens = await screensOf(daemon);
      expect(await daemon.stop()).toBe(0);

      expect(page).toMatch(/^\/hub\/plugins\/sample-plugin\/[0-9a-f]{12}\/meta\.js$/u);
      expect(row).toMatchObject({
        state: 'ready',
        hub: null,
        slots: [{ slot: 'market.meta', game: 'poe2', takenBy: null }],
      });
      expect(served).toEqual([`200 ${PAGE}`, `200 ${STYLE}`]);
      expect(screens).toEqual([]);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'a missing file of a view leaves the own screen, a missing file of the screen leaves the view, and a path no URL can hold fails its plugin alone',
    async () => {
      const slot = { slot: 'market.meta', games: ['poe2'], page: 'meta.js', assets: [] } as const;
      const own = { 'page.js': PAGE, 'page.css': STYLE } as const;
      const given = [
        ['no-page', { hub: HUB, slots: [slot] }, { 'meta.js': PAGE }],
        ['no-view', { hub: HUB, slots: [slot] }, own],
        ['spaced', { slots: [{ ...slot, page: 'my meta.js' }] }, { 'my meta.js': PAGE }],
      ] as const;
      const names = given.map(([name]) => name);
      const dataDir = await daemons.folder(enabledFor(names));
      for (const [name, members, files] of given) {
        const manifest = JSON.stringify(manifestOf(name, members));
        await plantPluginFiles(dataDir, name, { 'plugin.json': manifest, ...files });
      }
      const daemon = await daemons.start({
        ...{ dataDir, modules, http: NO_HTTP },
        plugins: {
          importModule: importerOf(Object.fromEntries(names.map((name) => [name, { name }]))),
        },
      });
      const rows = await rowsOf(daemon);
      const screens = await screensOf(daemon);
      expect(await daemon.stop()).toBe(0);

      const fileOf = (url: string | null | undefined) => url?.split('/').at(-1) ?? null;
      expect(
        rows.map(({ name, state, hub, slots }) => [
          ...[name, state, fileOf(hub?.page), fileOf(slots?.[0]?.page)],
        ]),
      ).toEqual([
        ['no-page', 'ready', null, 'meta.js'],
        ['no-view', 'ready', 'page.js', null],
        ['spaced', 'failed', null, null],
      ]);
      expect(screens.map(({ id }) => id)).toEqual(['no-view']);
    },
    TEST_TIMEOUT_MS,
  );

  it('the files answer without the token with their type and the immutable headers; a missing file leaves that plugin without a page, logged', async () => {
    const dataDir = await daemons.folder();
    await plant(dataDir, PAGE);
    await plantFile(dataDir, join('plugins', 'broken', 'page.js'), PAGE);
    const lines: unknown[] = [];
    const dir = (name: string) => join(dataDir, 'plugins', name);
    const assets = await readPluginAssets(
      [
        { name: NAME, dir: dir(NAME), page: 'page.js', assets: ['page.css'] },
        { name: 'broken', dir: dir('broken'), page: 'page.js', assets: ['gone.css'] },
      ],
      {
        fs: createFsAdapter(),
        warn: (fields, line) => {
          lines.push([fields['plugin'], line]);
        },
      },
    );
    const open = new Set(assets.files.keys());
    const app = createServer({
      port: PORT,
      token: 'a'.repeat(64),
      logger: pino({ level: 'silent' }),
      open: (method, url) => method === 'GET' && url !== undefined && open.has(url),
    });
    registerPluginAssets(app, assets);
    const css = [...open].find((path) => path.endsWith('.css')) ?? '';
    const host = `127.0.0.1:${String(PORT)}`;
    const answer = await app.inject({ method: 'GET', url: css, headers: { host } });
    await app.close();

    expect([...assets.pages.keys()]).toEqual([NAME]);
    expect(answer.statusCode).toBe(200);
    expect(answer.headers['content-type']).toBe('text/css; charset=utf-8');
    expect(answer.headers['cache-control']).toBe('public, max-age=31536000, immutable');
    expect(answer.body).toBe(STYLE);
    expect(lines).toEqual([['broken', 'plugin.hub-assets-refused']]);
  });
});
