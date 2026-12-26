// @layer unit. S48 R25 (review W2 follow-up): a plugin failed by the loader's own step after its context was issued has that context switched off, so a grant it queued is withdrawn.
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { registerPlugins } from './plugin-register.ts';
import { rowState } from './plugin-rows.ts';
import type { PluginEntry } from './plugins.ts';
import { inertPluginStore, world } from './plugin-context.testing.ts';

const entryOf = (): PluginEntry => ({
  found: { folder: 'acme', dir: 'unused', manifest: null, problem: null },
  name: 'acme',
  row: rowState('ready', null),
  notice: null,
  dataDir: 'unused',
  plugin: {
    name: 'acme',
    dependsOn: [],
    settings: z.strictObject({}),
    start: async () => Promise.resolve({}),
    transports: null,
  },
  parts: null,
  host: null,
});

describe('plugin register', () => {
  it('a loader step that throws after the context was issued fails the plugin and switches its context off', async () => {
    const entry = entryOf();
    const { issued } = world();
    const switched: string[] = [];

    await registerPlugins({
      entries: [entry],
      moduleRows: [],
      openStore: async () => Promise.resolve({ ok: true, value: inertPluginStore() }),
      contextFor: () => ({
        ...issued,
        switchOff: () => {
          switched.push('off');
          issued.switchOff();
        },
      }),
      settingsFor: () => undefined,
      clock: {
        monoMs: () => 0,
        setTimer: () => {
          throw new Error('timer refused');
        },
      },
      log: { warn: () => undefined },
    });

    expect([entry.row.state(), entry.row.error()]).toEqual(['failed', 'register: timer refused']);
    expect(switched).toEqual(['off']);
  });
});
