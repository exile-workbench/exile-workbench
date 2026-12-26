// @layer module. S48 R29, R30, R35, R36 / AC24, AC40: a plugin of the composed daemon reads the build the pob module keeps, and the characters of both sources.
import { parseJsonText } from '@exile-workbench/contracts';
import type { PluginContext, PluginDefinition } from '@exile-workbench/plugin-api';
import { afterEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { localDaemons } from '../../test/local-daemon.ts';
import { defineModule, type Peers } from '../define-module.ts';
import { MODULES } from '../modules.ts';
import {
  enabledFor,
  getRoute,
  importerOf,
  NO_HTTP,
  TEST_TIMEOUT_MS,
} from './plugins-daemon.testkit.ts';
import { manifestOf, plantPlugins } from './plugins.testkit.ts';

const USED = [
  'presence',
  'status',
  'jobs',
  'bank',
  'trade',
  'settings',
  'lifecycle',
  'pob',
  'characters',
] as const;
const BUILD = { class: 'Lich', mainSkill: 'Essence Drain', level: 91, loadedAtMs: 7 } as const;

const unused = (): never => {
  throw new Error('not used');
};

/** The peer of the agent module with its link door alone, which says what it was asked. */
const doorsModule = () => {
  const agentDoors: NonNullable<Peers['agentDoors']> = {
    ...{ search: unused, price: unused, rates: unused, ninja: unused, itemFilters: unused },
    ...{ character: unused, characters: unused, ladder: unused },
    buildSite: async ({ link }) =>
      Promise.resolve({ ok: false, code: 'site-down', message: `asked ${link}` }),
  };
  return defineModule({
    ...{ name: 'doors', dependsOn: [], optional: true, settings: z.strictObject({}) },
    register: async () => Promise.resolve({ provides: { agentDoors } }),
  });
};

describe('ctx.build and ctx.characters in the composed daemon', () => {
  const daemons = localDaemons();
  afterEach(daemons.clean);

  it(
    'answer the kept build of the asked game and its loaded and seen characters',
    async () => {
      const given: PluginContext<unknown>[] = [];
      const demo: PluginDefinition<unknown> = {
        name: 'demo',
        register: async (ctx: PluginContext<unknown>) => {
          given.push(ctx);
          const answer = () => ({
            poe1: ctx.build?.('poe1') ?? null,
            poe2: ctx.build?.('poe2') ?? null,
            characters: ctx.characters?.('poe2') ?? null,
          });
          ctx.routes.route(getRoute('/v1/plugins/demo/build', answer, z.any()));
          return Promise.resolve({});
        },
      };
      const dataDir = await daemons.folder(enabledFor(['demo']));
      await plantPlugins(dataDir, [{ folder: 'demo', manifest: manifestOf('demo') }]);
      const daemon = await daemons.start({
        dataDir,
        http: NO_HTTP,
        plugins: { importModule: importerOf({ demo }) },
        modules: [
          ...MODULES.filter(({ name }) => USED.some((used) => used === name)),
          doorsModule(),
        ],
      });
      await daemon.ctx.store.meta.putDurable('loaded_build:poe2', JSON.stringify(BUILD));
      const own = [{ name: 'Character1', code: 'eNcode', baseClass: 'Witch', build: BUILD }];
      await daemon.ctx.store.meta.putDurable('loaded_characters:poe2', JSON.stringify(own));
      const first = { atMs: 9, level: 12, class: 'Monk' };
      const seen = { name: 'Other1', class: 'Monk', level: 12, seenAtMs: 9, first };
      const log = { offset: 1, head: null, latestAtMs: 9, cutAtMs: null, seen: [seen] };
      await daemon.ctx.store.meta.putDurable('client_log:poe2', JSON.stringify(log));

      const { text } = await daemon.call('GET', '/v1/plugins/demo/build');
      const link = await given[0]?.buildSite?.('https://pobb.in/abc');
      expect(link).toMatchObject({ ok: false, message: 'asked https://pobb.in/abc' });
      expect(await daemon.stop()).toBe(0);
      const characters = [
        ...[{ name: 'Other1', class: 'Monk', level: 12, lastSeenAtMs: 9, build: null }],
        {
          ...{ name: 'Character1', class: 'Lich', level: 91, lastSeenAtMs: 7 },
          build: { code: 'eNcode', mainSkill: 'Essence Drain', loadedAtMs: 7 },
        },
      ];
      expect(parseJsonText(text)).toEqual({
        ok: true,
        value: { poe1: null, poe2: BUILD, characters },
      });
    },
    TEST_TIMEOUT_MS,
  );
});
