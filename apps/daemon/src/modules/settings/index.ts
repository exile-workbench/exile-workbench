// The settings module (S16 R1 to R6): GET /settings and PUT /settings/:section, the one writer of settings.json. Optional: a failed register never blocks the start.
// S16 R36-R39 (amendment of 09.12.2026): the league watch over both games' trade-site lists and the switch and dismiss routes.
import type { Game, Result } from '@exile-workbench/contracts';
import type { ClientError } from '@exile-workbench/trade';
import { z } from 'zod';
import {
  defineModule,
  type BaseContext,
  type SettingsFile,
  type SettingsFileReader,
} from '../../define-module.ts';
import { registerLeagueRoutes } from './league-routes.ts';
import { createEpochKeeper, metaEpochStore } from './league-epoch.ts';
import {
  createLeagueWatch,
  datedOf,
  TRADE_OFF,
  type ListRead,
  type ListReadMode,
} from './league-watch.ts';
import { registerSettingsRoutes } from './routes.ts';
import { scheduleLeagueReads } from './league-reads.ts';
import { sectionsOf } from './sections.ts';

/** R2: only this module's context carries the writer. */
const hasUpdate = (file: SettingsFileReader | SettingsFile): file is SettingsFile =>
  'update' in file;

const ORIGIN = 'settings';
const DISMISSED_KEY = (game: Game): string => `settings.league-dismissed.${game}`;

/** One line per client failure: its kind and cause, never a body or a header. */
const errorTextOf = (error: ClientError): string => {
  switch (error.kind) {
    case 'trade-error':
      return `GGG answered ${String(error.status)}`;
    case 'transport':
      return `transport: ${error.cause}`;
    case 'refused':
      return `refused: ${error.reason}`;
  }
};

/** R36's schedule reads at `agent` through the memo; R38's forced read rides the click's priority past it. */
const CALL_OF = {
  watch: { priority: 'agent', origin: ORIGIN },
  switch: { priority: 'click', origin: ORIGIN, reread: true },
} as const satisfies Record<ListReadMode, object>;

type Ctx = Pick<BaseContext, 'peers' | 'leagueOf' | 'poe2League' | 'clock' | 'store' | 'logger'>;

/** R36: a game's list through its trade client (the memo and the bank), never another path. */
const readListOf =
  (ctx: Ctx, signal: AbortSignal) =>
  async (game: Game, mode: ListReadMode): Promise<Result<ListRead, string>> => {
    const call = { ...CALL_OF[mode], signal };
    // Each game's answer shape: PoE2's { result }, PoE1's bare list (S22 R6).
    const read =
      game === 'poe2'
        ? await ctx.peers
            .tradeFor?.('poe2')
            ?.leagues(call)
            .then((result) =>
              result.ok
                ? { ...result, ids: result.value.answer.result.map((league) => league.id) }
                : result,
            )
        : await ctx.peers
            .tradeFor?.('poe1')
            ?.leagues(call)
            .then((result) =>
              result.ok
                ? {
                    ...result,
                    ids: result.value.answer.map((league) => league.id),
                    leagues: datedOf(result.value.answer),
                  }
                : result,
            );
    if (read === undefined) {
      return { ok: false, error: TRADE_OFF };
    }
    if (!read.ok) {
      return { ok: false, error: errorTextOf(read.error) };
    }
    const { ageMs, lastError } = read.value;
    return {
      ok: true,
      value: {
        ids: read.ids,
        ...('leagues' in read ? { leagues: read.leagues } : {}),
        ageMs,
        error: lastError === null ? null : errorTextOf(lastError),
      },
    };
  };

const leagueOfCtx =
  (ctx: Ctx) =>
  (game: Game): string | null =>
    ctx.leagueOf?.(game) ?? (game === 'poe2' ? ctx.poe2League() : null);

/** A5: the dismissed name per game, held in memory, stored in PoE2's meta. */
const dismissedOf = (ctx: Ctx) => {
  const read = (game: Game): string | null => {
    const got = ctx.store.meta.get(DISMISSED_KEY(game));
    return got.ok ? got.value : null;
  };
  const held: Record<Game, string | null> = { poe1: read('poe1'), poe2: read('poe2') };
  return {
    get: (game: Game) => held[game],
    put: async (game: Game, league: string) => {
      await ctx.store.meta.putDurable(DISMISSED_KEY(game), league);
      held[game] = league;
    },
  };
};

export const settingsModule = defineModule({
  name: 'settings',
  dependsOn: [],
  optional: true,
  settings: z.strictObject({}),
  register: async (ctx) => {
    const file = ctx.settingsFile;
    if (!hasUpdate(file)) {
      throw new Error('the settings module needs the settings writer from the root');
    }
    await registerSettingsRoutes(ctx.routes, {
      file,
      sections: sectionsOf(file.schemas),
      publish: ctx.bus.publish,
    });
    // S48 R12: the Plugins screen writes the `plugins` section through these routes.
    ctx.hub.screen({
      id: 'plugins',
      section: 'run',
      title: 'Plugins',
      games: ['poe1', 'poe2'],
      noData: {},
    });
    const stopping = new AbortController();
    const leagueOf = leagueOfCtx(ctx);
    const watch = createLeagueWatch({
      readList: readListOf(ctx, stopping.signal),
      configured: leagueOf,
      wallMs: ctx.clock.nowMs,
      monoMs: ctx.clock.monoMs,
      dismissed: dismissedOf(ctx),
      epochs: createEpochKeeper(
        metaEpochStore(ctx.store.meta),
        (fields, msg) => {
          ctx.logger.warn(fields, msg);
        },
        ctx.clock.nowMs(),
      ),
    });
    await registerLeagueRoutes(ctx.routes, {
      file,
      watch,
      leagueOf,
      publish: ctx.bus.publish,
    });
    // R36: at register, then every LEAGUE_READ_EVERY_MS; a read in flight ends with the module's stop.
    const stopReads = scheduleLeagueReads({
      refresh: watch.refresh,
      setTimer: ctx.clock.setTimer,
      awaitingChallenge: watch.awaitingChallenge,
      onError: (error) => {
        ctx.logger.warn({ err: error }, 'settings.league-read-failed');
      },
    });
    return {
      provides: { leagues: watch.views, leagueEpochMs: watch.epochMs, leagueList: watch.heldOf },
      stop: async () => {
        stopping.abort(new Error('the settings module stops'));
        stopReads();
        return Promise.resolve();
      },
    };
  },
});
