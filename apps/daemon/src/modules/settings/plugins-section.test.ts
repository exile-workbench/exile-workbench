// @layer module. S48 D-S48-7, R2, R21 / AC8 (daemon half): PUT /settings/plugins through the daemon's server and guards writes the `plugins` section, and the next start's enabled set reads it.
import type { FastifyInstance } from 'fastify';
import { pino } from 'pino';
import { describe, expect, it } from 'vitest';
import { createBus } from '../../bus.ts';
import { enabledPluginsOf } from '../../compose-plugins.ts';
import { createServer } from '../../http/server.ts';
import { MODULES } from '../../modules.ts';
import { testSettingsFile } from '../../settings-file.testing.ts';
import { settingsSchemasOf } from '../../start/store.ts';
import { registerSettingsRoutes } from './routes.ts';
import { sectionsOf } from './sections.ts';

const PORT = 17864;
const TOKEN = 'c4'.repeat(32);
const HOST = `127.0.0.1:${String(PORT)}`;

const rig = async () => {
  const file = testSettingsFile(undefined, settingsSchemasOf(MODULES));
  const app = createServer({ port: PORT, token: TOKEN, logger: pino({ level: 'silent' }) });
  const bus = createBus({ nowMs: () => 0, log: { warn: () => undefined, info: () => undefined } });
  await registerSettingsRoutes(app, {
    file,
    sections: sectionsOf(file.schemas),
    publish: bus.contextFor('settings').publish,
  });
  await app.ready();
  return { app, file };
};

const putPlugins = async (app: FastifyInstance, body: unknown) =>
  app.inject({
    method: 'PUT',
    url: '/settings/plugins',
    headers: { host: HOST, 'content-type': 'application/json', 'x-apt-token': TOKEN },
    payload: JSON.stringify(body),
  });

const NO_FLAG = { noPlugins: false } as const;

describe('plugins section', () => {
  it('enable and disable write the section and the next load honours it', async () => {
    const { app, file } = await rig();

    const enabled = await putPlugins(app, {
      enabled: { acme: { version: '1.0.0' } },
      safeStart: null,
    });
    const afterEnable = enabledPluginsOf(file.read(), NO_FLAG);
    const disabled = await putPlugins(app, { enabled: {}, safeStart: null });
    const afterDisable = enabledPluginsOf(file.read(), NO_FLAG);
    const bad = await putPlugins(app, { enabled: { 'Not A Name': { version: '1.0.0' } } });
    const safe = await putPlugins(app, {
      enabled: { acme: { version: '1.0.0' } },
      safeStart: { atUtc: '2026-12-19T05:00:00.000Z' },
    });
    const afterSafe = enabledPluginsOf(file.read(), NO_FLAG);
    await app.close();

    expect([enabled.statusCode, disabled.statusCode, bad.statusCode, safe.statusCode]).toEqual([
      200, 200, 400, 200,
    ]);
    expect([afterEnable.mode, [...afterEnable.enabled.keys()]]).toEqual(['normal', ['acme']]);
    expect([afterDisable.mode, [...afterDisable.enabled.keys()]]).toEqual(['normal', []]);
    expect(afterSafe.mode).toBe('safe-start');
    expect(enabledPluginsOf(file.read(), { noPlugins: true }).mode).toBe('no-plugins');
  });
});
