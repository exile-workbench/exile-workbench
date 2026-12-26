// The characters module (S48 R35 to R38): the user's loaded characters and those each game's client log showed, as one list a game behind the peer `characters`, the log read by one in-process job.
import type { Game } from '@exile-workbench/contracts';
import { charactersOf, LogStateSchema } from '@exile-workbench/game-data';
import type { z } from 'zod';
import { createFsAdapter, type FsAdapter } from '../../adapters/fs.ts';
import { defineModule, type BaseContext, type ModuleDefinition } from '../../define-module.ts';
import { createKept } from '../../kept-in-meta.ts';
import { installedClientLog } from './log-place.ts';
import { createLogWatch } from './log-watch.ts';
import { CharactersSettingsSchema } from './settings.ts';

type CharactersSettings = z.infer<typeof CharactersSettingsSchema>;

/** Every 30 s while the log grows, up to 5 min while it does not: then a look is one stat and the file's first bytes. */
const JOB_SPEC = {
  name: 'characters',
  game: null,
  intervalMs: 30_000,
  ceilingMs: 300_000,
  jitter: 0.3,
  standDownMs: 3_600_000,
  degradedAfterMs: 3_600_000,
  presence: { policy: 'ignore', unknown: 'run' },
} as const;

type CharacterFiles = Pick<FsAdapter, 'fileSize' | 'readRange' | 'registryText'>;

const watchOf = (
  game: Game,
  ctx: BaseContext & { readonly settings: CharactersSettings },
  files: CharacterFiles,
) => {
  const setting = ctx.settings.clientLog[game];
  return createLogWatch({
    files,
    find: async (signal) => (setting === '' ? installedClientLog(game, files, signal) : setting),
    kept: createKept({
      ...{ meta: ctx.store.meta, key: `client_log:${game}`, schema: LogStateSchema },
      what: 'a read of the client log',
      unread: (reason) => {
        ctx.logger.warn({ game, reason }, 'characters.seen-unread');
      },
      notKept: (reason) => {
        ctx.logger.warn({ game, reason }, 'characters.seen-not-kept');
      },
    }),
    monoMs: ctx.clock.monoMs,
    unread: (reason) => {
      ctx.logger.warn({ game, reason }, 'characters.log-unread');
    },
  });
};

/** `files` is the test seam. Absent in production. */
export const charactersDefinition = (
  files: CharacterFiles = createFsAdapter(),
): ModuleDefinition<CharactersSettings> => ({
  name: 'characters',
  optional: true,
  dependsOn: ['jobs'],
  settings: CharactersSettingsSchema,
  register: async (ctx) => {
    const { enabled } = ctx.settings;
    const logs = { poe1: watchOf('poe1', ctx, files), poe2: watchOf('poe2', ctx, files) } as const;
    // R38: a log nobody asks about is not read. The pob module asks about PoE2's.
    const isAsked = (game: Game): boolean =>
      (ctx.daemon.view().plugins?.ready ?? 0) > 0 ||
      (game === 'poe2' && ctx.peers.followsPlayed === true);
    const job = ctx.jobs.define({
      ...JOB_SPEC,
      kind: 'in-process',
      enabled: () => enabled,
      tick: async (signal) => {
        const asked = (['poe1', 'poe2'] as const).filter(isAsked);
        const added = await Promise.all(asked.map(async (game) => logs[game].look(signal)));
        return added.includes(true) ? 'changed' : 'unchanged';
      },
    });
    job.start();
    return Promise.resolve({
      stop: job.stop,
      provides: {
        characters: (game: Game) =>
          charactersOf(ctx.peers.loadedCharacters?.(game) ?? [], enabled ? logs[game].seen() : []),
      },
    });
  },
});

export const charactersModule = defineModule(charactersDefinition());
