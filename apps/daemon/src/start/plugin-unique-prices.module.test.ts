// @layer module. S48 R45 / AC49: a plugin of the composed daemon reads the stored prices of uniques, marked by the real item table where the lines vary, and nothing is sent for it, with a pass stored or with none.
import { LeagueIdSchema } from '@exile-workbench/contracts';
import { ensureEe2CoreBundle } from '@exile-workbench/game-data/build';
import type { PluginContext, PluginDefinition } from '@exile-workbench/plugin-api';
import { afterEach, describe, expect, it } from 'vitest';
import { CONTACT, localDaemons, type LocalDaemon } from '../../test/local-daemon.ts';
import { MODULES } from '../modules.ts';
import { headhunterPass } from '../unique-pass.testing.ts';
import { gameDataDir } from './game-data.testing.ts';
import { enabledFor, importerOf, TEST_TIMEOUT_MS } from './plugins-daemon.testkit.ts';
import { manifestOf, plantPlugins } from './plugins.testkit.ts';

const USED = 'presence status jobs bank trade settings lifecycle ninja'.split(' ');
const LEAGUE = LeagueIdSchema.parse('Dawn');

/** A daemon with one plugin, a transport that counts what is sent to poe.ninja, and the league configured. */
const started = async (daemons: ReturnType<typeof localDaemons>) => {
  const given: PluginContext<unknown>[] = [];
  const demo: PluginDefinition<unknown> = {
    name: 'demo',
    register: async (ctx: PluginContext<unknown>) => {
      given.push(ctx);
      return Promise.resolve({});
    },
  };
  const sent: string[] = [];
  const dataDir = await daemons.folder({
    ...enabledFor(['demo']),
    trade: { contact: CONTACT, poe2League: LEAGUE },
  });
  await plantPlugins(dataDir, [{ folder: 'demo', manifest: manifestOf('demo') }]);
  const daemon = await daemons.start({
    dataDir,
    http: async (url) => {
      sent.push(url);
      return Promise.reject(new Error('no network in tests'));
    },
    plugins: { importModule: importerOf({ demo }) },
    gameData: { dir: gameDataDir(), bundleUrl: await ensureEe2CoreBundle() },
    modules: MODULES.filter(({ name }) => USED.includes(name)),
  });
  return {
    daemon,
    ask: (names: readonly string[]) => given[0]?.uniquePrices?.('poe2', names),
    toNinja: () => sent.filter((url) => new URL(url).hostname === 'poe.ninja'),
  };
};

/** Long enough for a download a read had started to reach the transport: turns of the event loop, no wait. */
const turns = async ({ ctx }: LocalDaemon): Promise<void> => {
  for (let n = 0; n < 50; n += 1) {
    await ctx.clock.sleep(0);
  }
};

describe('ctx.uniquePrices in the composed daemon', () => {
  const daemons = localDaemons();
  afterEach(daemons.clean);

  it(
    'answers the newest stored pass of the configured league and sends nothing, with no pass stored too',
    async () => {
      const { daemon, ask, toNinja } = await started(daemons);
      const names = ['Headhunter', 'Prism of Belief', 'Nobody'];

      expect(ask(names)).toEqual({ state: 'no-pass', league: LEAGUE });
      await turns(daemon);
      expect(toNinja()).toEqual([]);

      const now = daemon.ctx.clock.nowMs();
      expect(
        (await daemon.ctx.store.ninja.insertPass(headhunterPass(LEAGUE, now - 60_000))).ok,
      ).toBe(true);
      const price = { divines: 9, chaos: 180, exalted: 3600, listings: 12, thin: false, bases: 1 };
      expect(ask(names)).toEqual({
        ...{ state: 'ready', league: LEAGUE, downloadedAtMs: now - 60_000 },
        prices: {
          Headhunter: price,
          'Prism of Belief': { ...price, divines: 0.01, chaos: 0.2, exalted: 4, linesVary: true },
          Nobody: null,
        },
      });
      await turns(daemon);
      expect(toNinja()).toEqual([]);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'the counter counts: a read of the view with no pass stored asks poe.ninja at once',
    async () => {
      const { daemon, toNinja } = await started(daemons);
      daemon.ctx.peers.ninja?.view(LEAGUE);
      await expect.poll(() => toNinja().length).toBeGreaterThan(0);
    },
    TEST_TIMEOUT_MS,
  );
});
