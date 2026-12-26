// @layer module. S48 D-S48-6, R14 / AC7 (daemon half): the overlay files of a ready plugin, only the manifest's, over a real Fastify instance and a temp plugin folder.
import { join } from 'node:path';
import {
  PluginPanelsAnswerSchema,
  type PluginManifest,
  type PluginState,
} from '@exile-workbench/contracts/plugins';
import { fastify } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { apiErrorHandler } from '../http/api-error.ts';
import { useZodProvider } from '../http/zod-provider.ts';
import {
  hashOf,
  PLUGIN_PANELS_URL,
  registerPluginOverlayFiles,
  type OverlaySource,
} from './plugin-overlay-files.ts';
import { plantPluginFiles, tempFolders } from './plugins.testkit.ts';

const PANEL = 'export default (element) => { element.textContent = "acme"; };\n';
const STYLE = '.acme { color: red; }\n';
const LOGO = '<svg xmlns="http://www.w3.org/2000/svg"/>\n';
const SECRET = 'not an overlay file\n';

const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);

const manifestOf = (name: string, games: readonly ('poe1' | 'poe2')[]): PluginManifest => ({
  name,
  version: '1.0.0',
  api: 1,
  entry: 'index.mjs',
  overlay: { panel: 'panel.js', assets: ['ui/style.css', 'ui\\logo.svg'], title: 'Acme', games },
});

const sourceOf = (
  dir: string,
  name: string,
  { state, games = ['poe2'] }: { state: PluginState; games?: readonly ('poe1' | 'poe2')[] },
): OverlaySource => ({
  name,
  found: { dir, manifest: manifestOf(name, games) },
  row: { state: () => state },
});

describe('plugin overlay files', () => {
  const temp = tempFolders();
  const world = { dir: '' };

  beforeAll(async () => {
    const dataDir = await temp.make();
    world.dir = join(dataDir, 'plugins', 'acme');
    await plantPluginFiles(dataDir, 'acme', {
      'panel.js': PANEL,
      'ui/style.css': STYLE,
      'ui/logo.svg': LOGO,
      'index.mjs': SECRET,
      'plugin.json': SECRET,
    });
  });

  afterAll(async () => {
    await temp.clean();
  });

  const appOf = (entries: readonly OverlaySource[]) => {
    const app = useZodProvider(fastify());
    // The daemon's error handler: a refused param answers its ApiError 400, as on the real server.
    app.setErrorHandler(apiErrorHandler);
    registerPluginOverlayFiles(app, { entries, log: { warn: () => undefined } });
    return app;
  };

  it('serves only the manifest files', async () => {
    const app = appOf([sourceOf(world.dir, 'acme', { state: 'ready' })]);
    const hash = hashOf(bytes(PANEL));
    const url = (file: string) => `/v1/plugins/acme/overlay/${hash}/${file}`;

    const panel = await app.inject({ method: 'GET', url: url('panel.js') });
    const style = await app.inject({ method: 'GET', url: url('ui/style.css') });
    const logo = await app.inject({ method: 'GET', url: url('ui/logo.svg') });
    const refused = await Promise.all(
      ['index.mjs', 'plugin.json', 'ui/../index.mjs', '..%2Fplugin.json', 'ui', 'UI/style.css'].map(
        async (file) => (await app.inject({ method: 'GET', url: url(file) })).statusCode,
      ),
    );
    await app.close();

    expect([panel.statusCode, panel.headers['content-type'], panel.body]).toEqual([
      200,
      'text/javascript; charset=utf-8',
      PANEL,
    ]);
    expect(panel.headers['x-content-type-options']).toBe('nosniff');
    expect([style.statusCode, style.body]).toEqual([200, STYLE]);
    expect([logo.statusCode, logo.headers['content-type'], logo.body]).toEqual([
      200,
      'image/svg+xml',
      LOGO,
    ]);
    expect(refused).toEqual([404, 404, 404, 404, 404, 404]);
  });

  it('refuses every file of a plugin not ready, an unknown name and a name failing LOCAL_ID', async () => {
    const app = appOf([
      sourceOf(world.dir, 'acme', { state: 'off' }),
      sourceOf(world.dir, 'failed-one', { state: 'failed' }),
    ]);
    const hash = hashOf(bytes(PANEL));
    const codes = await Promise.all(
      ['acme', 'failed-one', 'other', 'Acme', '-x'].map(
        async (name) =>
          (await app.inject({ method: 'GET', url: `/v1/plugins/${name}/overlay/${hash}/panel.js` }))
            .statusCode,
      ),
    );
    const panels = await app.inject({ method: 'GET', url: `${PLUGIN_PANELS_URL}?game=poe2` });
    await app.close();

    expect(codes).toEqual([404, 404, 404, 400, 400]);
    expect(panels.json()).toEqual({ ok: true, panels: [] });
  });

  it('lists the ready panels of the asked game with each file hash', async () => {
    const app = appOf([
      sourceOf(world.dir, 'acme', { state: 'ready', games: ['poe2'] }),
      sourceOf(world.dir, 'poe1-only', { state: 'ready', games: ['poe1'] }),
    ]);
    const poe2 = await app.inject({ method: 'GET', url: `${PLUGIN_PANELS_URL}?game=poe2` });
    const bad = await app.inject({ method: 'GET', url: `${PLUGIN_PANELS_URL}?game=poe3` });
    await app.close();

    expect(PluginPanelsAnswerSchema.parse(poe2.json())).toEqual({
      ok: true,
      panels: [
        {
          name: 'acme',
          title: 'Acme',
          panel: { file: 'panel.js', hash: hashOf(bytes(PANEL)) },
          assets: [
            { file: 'ui/style.css', hash: hashOf(bytes(STYLE)) },
            { file: 'ui/logo.svg', hash: hashOf(bytes(LOGO)) },
          ],
        },
      ],
    });
    expect(bad.statusCode).toBe(400);
  });
});
