// @layer e2e. S48 R4-R10, D-S48-11 / AC1, AC2, AC15: plugins in the composed daemon over a temp data folder (the spy importer hands their default exports), and the plugin step over a hand-driven clock and a real server.
import { join } from 'node:path';
import { parseJsonText } from '@exile-workbench/contracts';
import type { PluginContext, PluginDefinition } from '@exile-workbench/plugin-api';
import { PLUGIN_STORE_FILE } from '@exile-workbench/store';
import type { FastifyBaseLogger } from 'fastify';
import { pino } from 'pino';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { CONTACT, localDaemons } from '../../test/local-daemon.ts';
import { createServer } from '../http/server.ts';
import { useZodProvider } from '../http/zod-provider.ts';
import { issuePluginContext } from './plugin-context.ts';
import { inertPluginStore } from './plugin-context.testing.ts';
import { registerPlugins, stopPlugins } from './plugin-register.ts';
import {
  enabling,
  exists,
  handClock,
  manifestOf,
  plantPluginFiles,
  plantPlugins,
  rigOf,
  tempFolders,
  turn,
} from './plugins.testkit.ts';
import {
  enabledFor,
  getRoute,
  importerOf,
  NO_HTTP,
  statusOf,
  TEST_TIMEOUT_MS,
} from './plugins-daemon.testkit.ts';

const NAME = 'fixture-plugin';

describe('plugins', () => {
  const daemons = localDaemons();
  afterEach(daemons.clean);

  it(
    'an enabled fixture plugin answers its route, runs its job and migrates its store under plugin-data',
    async () => {
      const settings = z.strictObject({ label: z.string().default('none') });
      const fixture: PluginDefinition<z.infer<typeof settings>> = {
        name: NAME,
        settings,
        register: async (ctx: PluginContext<z.infer<typeof settings>>) => {
          ctx.jobs.define({
            name: 'fixture-tick',
            game: null,
            intervalMs: 3_600_000,
            ceilingMs: 5000,
            jitter: 0,
            standDownMs: 60_000,
            degradedAfterMs: 3_600_000,
            presence: { policy: 'ignore', unknown: 'run' },
            enabled: () => true,
            tick: async () => {
              ctx.pluginStore.run('INSERT INTO fixture_ticks DEFAULT VALUES', []);
              return Promise.resolve('changed');
            },
          });
          ctx.routes.route(
            getRoute(
              `/v1/plugins/${NAME}/ticks`,
              () => ({
                ticks: ctx.pluginStore.all('SELECT id FROM fixture_ticks', []).length,
                label: ctx.settings.label,
              }),
              z.strictObject({ ticks: z.int(), label: z.string() }),
            ),
          );
          return Promise.resolve({});
        },
      };
      const dataDir = await daemons.folder({
        ...enabledFor([NAME]),
        [`plugin.${NAME}`]: { label: 'set' },
      });
      await plantPlugins(dataDir, [
        { folder: NAME, manifest: manifestOf(NAME, { migrations: 'migrations' }) },
      ]);
      await plantPluginFiles(dataDir, NAME, {
        'migrations/0001-ticks.sql': 'CREATE TABLE fixture_ticks (id INTEGER PRIMARY KEY) STRICT;',
      });
      const daemon = await daemons.start({
        dataDir,
        http: NO_HTTP,
        plugins: { importModule: importerOf({ [NAME]: fixture }) },
      });

      const before = await daemon.call('GET', `/v1/plugins/${NAME}/ticks`);
      const run = await daemon.call('POST', '/jobs/fixture-tick/run', {});
      await vi.waitFor(async () => {
        const after = await daemon.call('GET', `/v1/plugins/${NAME}/ticks`);
        expect(parseJsonText(after.text)).toEqual({ ok: true, value: { ticks: 1, label: 'set' } });
      });
      const status = await statusOf(daemon);
      expect(await daemon.stop()).toBe(0);

      expect([before.status, parseJsonText(before.text)]).toEqual([
        200,
        { ok: true, value: { ticks: 0, label: 'set' } },
      ]);
      expect(run.status).toBe(202);
      expect(status.plugins).toEqual({ ready: 1, failed: 0, off: 0, identities: 0 });
      expect(await exists(join(dataDir, 'plugin-data', NAME, PLUGIN_STORE_FILE))).toBe(true);
      expect(await exists(join(dataDir, 'plugins', NAME, PLUGIN_STORE_FILE))).toBe(false);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'each failing step fails only that plugin, a missing dependsOn included, and every built-in module is ready',
    async () => {
      const throws: PluginDefinition<unknown> = {
        name: 'throws',
        register: async () => Promise.reject(new Error('register boom')),
      };
      const peer = {
        name: 'peer',
        register: async () => Promise.resolve({ provides: { game: () => null } }),
      };
      const needs: PluginDefinition<unknown> = {
        name: 'needs',
        dependsOn: ['vision'],
        register: async () => Promise.resolve({}),
      };
      const names = ['api-two', 'broken', 'needs', 'no-import', 'peer', 'shape', 'throws'];
      const dataDir = await daemons.folder({ trade: { contact: CONTACT }, ...enabledFor(names) });
      await plantPlugins(
        dataDir,
        names.map((name) => ({
          folder: name,
          manifest: manifestOf(name, name === 'api-two' ? { api: 2 } : {}),
        })),
      );
      await plantPluginFiles(dataDir, 'broken', { 'plugin.json': '{' });
      const daemon = await daemons.start({
        dataDir,
        http: NO_HTTP,
        plugins: {
          importModule: importerOf({
            throws,
            peer,
            needs,
            shape: { name: 'shape', start: () => undefined },
          }),
        },
      });

      const status = await statusOf(daemon);
      const ping = await daemon.call('GET', '/status');
      expect(await daemon.stop()).toBe(0);

      expect(ping.status).toBe(200);
      expect(status.modules.filter((m) => m.state !== 'ready')).toEqual([]);
      expect(status.plugins).toEqual({ ready: 0, failed: 7, off: 0, identities: 0 });
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "stops run in reverse load order before the modules', a throwing and an overrunning stop passed",
    async () => {
      const events: string[] = [];
      const stopping = (name: string): PluginDefinition<unknown> => ({
        name,
        register: async () =>
          Promise.resolve({
            stop: async () => {
              events.push(`${name} stop`);
              return name === 'beta' ? Promise.reject(new Error('stop boom')) : Promise.resolve();
            },
          }),
      });
      const names = ['alpha', 'beta', 'gamma'];
      const dataDir = await daemons.folder(enabledFor(names));
      await plantPlugins(
        dataDir,
        names.map((name) => ({ folder: name, manifest: manifestOf(name) })),
      );
      const daemon = await daemons.start({
        dataDir,
        http: NO_HTTP,
        plugins: {
          importModule: importerOf(Object.fromEntries(names.map((n) => [n, stopping(n)]))),
        },
        onModuleStop: () => {
          events.push('module stop');
        },
      });

      expect(await daemon.stop()).toBe(0);

      expect(events).toEqual(['gamma stop', 'beta stop', 'alpha stop', 'module stop']);
    },
    TEST_TIMEOUT_MS,
  );
});

const hostOf = (entry: { readonly host: PluginContext<unknown>['host'] | null }) => {
  if (entry.host === null) {
    throw new Error('no host');
  }
  return entry.host;
};

describe('the plugin step', () => {
  const temp = tempFolders();
  afterEach(temp.clean);

  it('a register hanging past 10000 ms fails, the server binds, and its late route is refused with no fatal path', async () => {
    const late = Promise.withResolvers<undefined>();
    const hanging = {
      name: 'hangs',
      register: async (ctx: PluginContext<unknown>) => {
        await late.promise;
        ctx.routes.route(
          getRoute(
            '/v1/plugins/hangs/late',
            () => ({ ok: true }),
            z.strictObject({ ok: z.boolean() }),
          ),
        );
        return {};
      },
    };
    const rig = await rigOf(temp, [{ folder: 'hangs', manifest: manifestOf('hangs') }]);
    const loaded = await rig.load({ hangs: () => ({ default: hanging }) }, enabling(['hangs']));
    const logger: FastifyBaseLogger = pino({ level: 'silent' });
    const app = useZodProvider(createServer({ port: 0, token: 'a'.repeat(64), logger }));
    const hand = handClock();
    const warned: string[] = [];
    const log = {
      warn: (_fields: Readonly<Record<string, unknown>>, line: string) => {
        warned.push(line);
      },
    };
    const rejections: unknown[] = [];
    const onRejection = (reason: unknown): void => {
      rejections.push(reason);
    };
    process.on('unhandledRejection', onRejection);

    const step = registerPlugins({
      entries: loaded.entries,
      moduleRows: [],
      openStore: async () => Promise.resolve({ ok: true, value: inertPluginStore() }),
      contextFor: (entry, pluginStore) =>
        issuePluginContext({
          name: entry.name,
          app,
          logger,
          bank: () => null,
          holds: () => false,
          leagues: () => null,
          build: () => null,
          characters: () => [],
          uniquePrices: () => ({ state: 'off', league: null }),
          buildSite: () => null,
          clock: {
            nowMs: () => 0,
            monoMs: hand.clock.monoMs,
            sleep: async () => Promise.resolve(),
          },
          status: { fail: () => undefined, off: () => undefined },
          jobs: {
            define: () => {
              throw new Error('not used');
            },
            state: { get: () => ({ ok: true, value: null }), put: () => undefined },
          },
          bus: {
            publish: () => undefined,
            telemetry: () => undefined,
            subscribe: () => () => undefined,
          },
          store: {
            meta: { get: () => ({ ok: true, value: null }), put: () => undefined },
            archive: { append: async () => Promise.reject(new Error('not used')) },
          },
          pluginStore,
          host: hostOf(entry),
          families: null,
          commands: () => null,
        }),
      settingsFor: () => undefined,
      clock: hand.clock,
      log,
    });
    await turn();
    hand.advance(9999);
    await turn();
    expect(loaded.entries[0]?.row.state()).toBe('ready');
    hand.advance(1);
    const stops = await step;
    await app.listen({ host: '127.0.0.1', port: 0 });
    late.resolve(undefined);
    await turn();
    const lateRoute = app.hasRoute({ method: 'GET', url: '/v1/plugins/hangs/late' });
    const bound = app.server.address();
    await stopPlugins(stops, { clock: hand.clock, log });
    await app.close();
    process.off('unhandledRejection', onRejection);

    const row = loaded.entries[0]?.row;
    expect([row?.state(), row?.error()]).toEqual(['failed', 'register: no answer in 10000 ms']);
    expect(lateRoute).toBe(false);
    expect(typeof bound === 'object' && bound !== null).toBe(true);
    expect(warned).toContain('plugin.register-late');
    expect(rejections).toEqual([]);
  });

  it('stops run in reverse load order, a throwing and an 10000 ms overrunning stop logged and passed', async () => {
    const hand = handClock();
    const events: string[] = [];
    const warned: unknown[] = [];
    const log = {
      warn: (fields: Readonly<Record<string, unknown>>) => {
        warned.push([fields['plugin'], fields['outcome']]);
      },
    };
    const closing = stopPlugins(
      [
        {
          name: 'one',
          stop: async () => {
            events.push('one');
            return Promise.resolve();
          },
        },
        {
          name: 'two',
          stop: async () => {
            events.push('two');
            return Promise.reject(new Error('x'));
          },
        },
        {
          name: 'three',
          stop: async () => {
            events.push('three');
            return new Promise<never>(() => undefined);
          },
        },
      ],
      { clock: hand.clock, log },
    );
    await turn();
    expect(events).toEqual(['three']);
    hand.advance(10_000);
    await closing;

    expect(events).toEqual(['three', 'two', 'one']);
    expect(warned).toEqual([
      ['three', 'overran'],
      ['two', 'threw'],
    ]);
    expect(hand.pending()).toBe(0);
  });
});
