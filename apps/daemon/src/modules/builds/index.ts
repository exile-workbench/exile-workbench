// The builds module (S35 R11): owns build_runs, build_characters and build_sightings in each game's store and hands
// `Store.builds` to the agent doors as a peer. No route and no job: only `daemon --rebuild builds` writes them in M3d.
import type { Game } from '@exile-workbench/contracts';
import { z } from 'zod';
import { defineModule } from '../../define-module.ts';

export const buildsModule = defineModule({
  name: 'builds',
  dependsOn: [],
  optional: true,
  settings: z.strictObject({}),
  register: async (ctx) => {
    const buildsFor = (game: Game) => {
      const store =
        ctx.storeFor?.(game) ?? (game === 'poe2' ? { ok: true as const, value: ctx.store } : null);
      return store?.ok === true ? store.value.builds : undefined;
    };
    return Promise.resolve({ provides: { buildsFor } });
  },
});
