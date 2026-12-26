// @layer module. S48 R4, R14, R17, R21: a plugin route that clashes fails that plugin alone with the overlay files' routes in place, and a crash note naming no plugin makes the next start safe.
import { join } from 'node:path';
import { parseJson, parseJsonText } from '@exile-workbench/contracts';
import { PluginsAnswerSchema } from '@exile-workbench/contracts/plugins';
import { PobCommandsAnswerSchema } from '@exile-workbench/contracts/pob';
import type { PluginDefinition } from '@exile-workbench/plugin-api';
import { afterEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { localDaemons } from '../../test/local-daemon.ts';
import { defineModule } from '../define-module.ts';
import { MODULES } from '../modules.ts';
import { pobDefinition } from '../modules/pob/index.ts';
import {
  enabledFor,
  getRoute,
  importerOf,
  NO_HTTP,
  statusOf,
  TEST_TIMEOUT_MS,
} from './plugins-daemon.testkit.ts';
import { exists, manifestOf, plantFile, plantPlugins } from './plugins.testkit.ts';

const NAME = 'fixture-plugin';
// local-daemon's default modules, the pob module added beside them.
const BESIDE_POB = [
  'presence',
  'status',
  'jobs',
  'bank',
  'trade',
  'settings',
  'lifecycle',
] as const;

describe('plugins at start', () => {
  const daemons = localDaemons();
  afterEach(daemons.clean);
  it(
    'a plugin route that clashes with a route already there fails that plugin alone: the start goes on, the other plugin is ready and the overlay panel list answers',
    async () => {
      const rows = getRoute(
        '/v1/plugins/clash/rows',
        () => ({ n: 1 }),
        z.strictObject({ n: z.int() }),
      );
      const clash: PluginDefinition<unknown> = {
        name: 'clash',
        register: async (ctx) => {
          ctx.routes.route(rows);
          ctx.routes.route(rows);
          return Promise.resolve({});
        },
      };
      const calm: PluginDefinition<unknown> = {
        name: 'calm',
        register: async (ctx) => {
          ctx.routes.route(
            getRoute('/v1/plugins/calm/rows', () => ({ n: 2 }), z.strictObject({ n: z.int() })),
          );
          return Promise.resolve({});
        },
      };
      const names = ['calm', 'clash'];
      const dataDir = await daemons.folder(enabledFor(names));
      await plantPlugins(
        dataDir,
        names.map((name) => ({ folder: name, manifest: manifestOf(name) })),
      );
      const daemon = await daemons.start({
        dataDir,
        http: NO_HTTP,
        plugins: { importModule: importerOf({ clash, calm }) },
      });

      const listed = parseJson(
        (await daemon.call('GET', '/v1/plugins')).text,
        PluginsAnswerSchema,
        'PluginsAnswer',
      );
      const calmRows = await daemon.call('GET', '/v1/plugins/calm/rows');
      const panels = await daemon.call('GET', '/v1/plugin-panels?game=poe2');
      expect(await daemon.stop()).toBe(0);

      const listedRows = listed.ok ? listed.value.plugins : [];
      expect(listedRows.map((r) => [r.name, r.state])).toEqual([
        ['calm', 'ready'],
        ['clash', 'failed'],
      ]);
      expect(listedRows[1]?.error).toMatch(/^register: /u);
      expect(parseJsonText(calmRows.text)).toEqual({ ok: true, value: { n: 2 } });
      expect(parseJsonText(panels.text)).toEqual({ ok: true, value: { ok: true, panels: [] } });
    },
    TEST_TIMEOUT_MS,
  );
  it(
    "a plugin's command is listed by GET /pob/commands as <plugin>_<name> and runs through POST /pob/run",
    async () => {
      const scanner: PluginDefinition<unknown> = {
        name: 'my-plugin',
        register: async (ctx) => {
          ctx.agent.command({
            name: 'scan-all',
            purpose: 'Counts.',
            input: z.strictObject({ n: z.int() }),
            run: async ({ n }) => Promise.resolve({ text: `scanned ${String(n)}`, data: { n } }),
          });
          return Promise.resolve({});
        },
      };
      const dataDir = await daemons.folder(enabledFor(['my-plugin']));
      await plantPlugins(dataDir, [{ folder: 'my-plugin', manifest: manifestOf('my-plugin') }]);
      // The pob module with no engine behind it: a plugin command runs without one.
      const pob = defineModule(
        pobDefinition({ open: async () => Promise.resolve({ ok: false, error: 'no engine' }) }),
      );
      const daemon = await daemons.start({
        dataDir,
        http: NO_HTTP,
        modules: [...MODULES.filter((m) => BESIDE_POB.some((name) => name === m.name)), pob],
        plugins: { importModule: importerOf({ 'my-plugin': scanner }) },
      });

      const listed = await daemon.call('GET', '/pob/commands');
      const ran = await daemon.call('POST', '/pob/run', {
        command: 'my-plugin_scan-all',
        args: { n: 3 },
      });
      expect(await daemon.stop()).toBe(0);

      expect(listed.status).toBe(200);
      const names = parseJson(listed.text, PobCommandsAnswerSchema, 'PobCommandsAnswer');
      expect(names.ok ? names.value.commands.map((c) => c.name) : []).toContain(
        'my-plugin_scan-all',
      );
      expect([ran.status, parseJsonText(ran.text)]).toEqual([
        200,
        { ok: true, value: { ok: true, text: 'scanned 3', data: { n: 3 } } },
      ]);
    },
    TEST_TIMEOUT_MS,
  );
  it(
    'a crash note naming no plugin, 5 s after a start with plugins, makes the next start safe: nothing imported, the daemon serves and GET /v1/plugins says why',
    async () => {
      const dataDir = await daemons.folder({ ...enabledFor([NAME]) });
      await plantPlugins(dataDir, [{ folder: NAME, manifest: manifestOf(NAME) }]);
      const note = { atUtc: '2026-12-19T05:00:00.000Z', uptimeMs: 5000, loaded: [NAME], named: [] };
      await plantFile(dataDir, 'plugin-crash.json', JSON.stringify(note));
      const importModule = importerOf({});
      const daemon = await daemons.start({ dataDir, http: NO_HTTP, plugins: { importModule } });

      const status = await statusOf(daemon);
      const rows = await daemon.call('GET', '/v1/plugins');
      expect(await daemon.stop()).toBe(0);

      expect(importModule).not.toHaveBeenCalled();
      expect(status.plugins).toEqual({ ready: 0, failed: 0, off: 1, identities: 0 });
      expect(rows.status).toBe(200);
      expect(parseJsonText(rows.text)).toMatchObject({
        ok: true,
        value: { ok: true, plugins: [{ name: NAME, state: 'off', error: 'safe start' }] },
      });
      expect(await exists(join(dataDir, 'plugin-crash.json'))).toBe(false);
    },
    TEST_TIMEOUT_MS,
  );
});
