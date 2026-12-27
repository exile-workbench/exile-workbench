// `ctx.agent.player` of the plugin context: the plugin's read of a met player, its answer checked, its throw logged with its name, and nothing of it left once it failed or was switched off.
import type { MetPlayer, PlayerAsk } from '@exile-workbench/contracts/pob';
import type { FastifyBaseLogger } from 'fastify';
import { z } from 'zod';
import type { Peers } from '../define-module.ts';
import type { At, Guard } from './plugin-context-guard.ts';

export type Players = NonNullable<Peers['players']>;

const WallMs = z.int().min(0).max(8_640_000_000_000_000);
const NameSchema = z.string().min(1).max(128);

// A plugin is plain JS: its answer is checked like every input.
const MetPlayerSchema: z.ZodType<MetPlayer> = z.discriminatedUnion('state', [
  z.strictObject({
    state: z.literal('held'),
    league: NameSchema,
    code: z.string().min(1),
    takenAtMs: WallMs,
    changedAtMs: WallMs.nullable(),
  }),
  z.strictObject({
    state: z.literal('no-code'),
    metAtMs: WallMs,
    reason: z.string().min(1).max(500),
    isAsked: z.boolean(),
  }),
  z.strictObject({ state: z.literal('unknown'), names: z.array(NameSchema).max(500) }),
]);

type PlayerParts = {
  readonly players: () => Players | null;
  readonly logger: Pick<FastifyBaseLogger, 'warn'>;
};

const unread = ({ plugin }: At): ReturnType<Players['read']> => ({
  ok: false,
  error: `the ${plugin} plugin failed, the daemon logged why`,
});

/** Adds the read, or answers the rule it breaks. */
export const addPlayerRead = (
  { players, logger }: PlayerParts,
  { guard, at }: { readonly guard: Guard; readonly at: At },
  read: (ask: PlayerAsk) => MetPlayer,
): string | null => {
  const store = players();
  if (!guard.state.window) {
    return 'after the register window';
  }
  if (store === null) {
    return 'no pob module';
  }
  return store.add((ask) => {
    if (!guard.state.on || guard.state.failed) {
      return { ok: true, value: null };
    }
    try {
      return { ok: true, value: MetPlayerSchema.parse(read(ask)) };
    } catch (error) {
      logger.warn({ ...at, err: error }, 'plugin.player-unread');
      return unread(at);
    }
  });
};
