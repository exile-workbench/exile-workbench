// @layer module. S48 R23 / AC44: in the composed daemon, where the bank reads its rows before a plugin registers, the window a plugin declares now governs over a store saved with an older one.
import type { PluginContext, PluginDefinition } from '@exile-workbench/plugin-api';
import { afterEach, describe, expect, it } from 'vitest';
import { localDaemons } from '../../test/local-daemon.ts';
import { enabledFor, importerOf, NO_HTTP, TEST_TIMEOUT_MS } from './plugins-daemon.testkit.ts';
import { manifestOf, plantPlugins } from './plugins.testkit.ts';

const FEED = 'plugin.demo.feed';

describe('a plugin family declared anew in the composed daemon', () => {
  const daemons = localDaemons();
  afterEach(daemons.clean);

  it(
    'is paced and saved by the window of the new version, the spend of the last start counted',
    async () => {
      const dataDir = await daemons.folder({
        ...enabledFor(['demo']),
        bank: { background: { enabled: true } },
      });
      await plantPlugins(dataDir, [{ folder: 'demo', manifest: manifestOf('demo') }]);
      // One daemon life of the version that declares `max` a minute: one grant, the pace the bank shows, the saved row.
      const lifeOf = async (max: number) => {
        const given = Promise.withResolvers<PluginContext<unknown>>();
        const demo: PluginDefinition<unknown> = {
          name: 'demo',
          register: async (ctx: PluginContext<unknown>) => {
            const window = { rule: '', max, periodMs: 3_600_000, timeoutMs: 1000 };
            ctx.trade.family({ name: 'feed', window });
            given.resolve(ctx);
            return Promise.resolve({});
          },
        };
        const daemon = await daemons.start({
          dataDir,
          http: NO_HTTP,
          plugins: { importModule: importerOf({ demo }) },
        });
        const { trade } = await given.promise;
        const grant = await trade.acquire?.('feed', AbortSignal.timeout(TEST_TIMEOUT_MS));
        const windows = daemon.ctx.peers.bankStatus()?.families[FEED]?.windows;
        const row = daemon.ctx.store.meta.get('bank_snapshot:own');
        expect(await daemon.stop()).toBe(0);
        return { grant, windows, saved: row.ok ? row.value : null };
      };

      const before = await lifeOf(20);
      const after = await lifeOf(8);

      expect(before.grant).toEqual({ kind: 'granted' });
      expect(before.windows).toMatchObject([{ rule: '', max: 20, used: 1 }]);
      expect(after.grant).toEqual({ kind: 'granted' });
      expect(after.windows).toMatchObject([{ rule: '', max: 8, used: 2 }]);
      expect(after.saved).toContain('"max":8,"periodMs":3600000');
      expect(after.saved).not.toContain('"max":20');
    },
    TEST_TIMEOUT_MS,
  );
});
