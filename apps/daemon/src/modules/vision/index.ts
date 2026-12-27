// The vision module: POST /vision/read reads the game's window with ew-vision.exe, names what stands there and prices it by name from poe.ninja; off with its reason, it answers "not sure" and stops nothing else.
import { z } from 'zod';
import type { Game, Result } from '@exile-workbench/contracts';
import type { VisionAnswer, VisionRequest } from '@exile-workbench/contracts/vision';
import type { GameData } from '@exile-workbench/game-data';
import {
  createNameIndex,
  decideScreen,
  panelLines,
  screenLines,
  type NameIndex,
} from '@exile-workbench/vision';
import { createNodeSpawn, type Spawn } from '@exile-workbench/workers';
import { createFsAdapter, readDataFile, type FsAdapter } from '../../adapters/fs.ts';
import { defineModule, type BaseContext, type ModuleDefinition } from '../../define-module.ts';
import { jobLogOf } from '../../job-log.ts';
import { findProgram, type ReadFile } from '../../vision-program.ts';
import { answerOf, isUnsure, loggedOf, notSureOf } from './answer.ts';
import { dropOldPictures } from './kept-pictures.ts';
import { createPriceByName, type PriceByName } from './prices.ts';
import { createReader, type Reader } from './reader.ts';
import { registerVisionRoute } from './route.ts';

/** The installer ships the program always, `enabled` turns it on. `keepUnsure`: the program may keep the picture of a "not sure" and of a list with a row nobody could read or name. */
const VisionSettingsSchema = z.strictObject({
  enabled: z.boolean().default(false),
  keepUnsure: z.boolean().default(false),
});

type VisionSettings = z.infer<typeof VisionSettingsSchema>;

/** The test seam: a fake child, a fake program file and fake kept pictures. Absent in production. */
type VisionSeam = {
  readonly spawn?: Spawn;
  readonly readFile?: ReadFile;
  readonly pictures?: Pick<FsAdapter, 'listNames' | 'removeFile'>;
};

const gameDataOf = (ctx: BaseContext, game: Game): Result<GameData, string> =>
  ctx.gameDataOf?.(game) ?? (game === 'poe2' ? ctx.gameData : { ok: false, error: 'no PoE1 data' });

/** One name index per game, built at its first read. */
const namesOver = (ctx: BaseContext): ((game: Game) => Result<NameIndex, string>) => {
  const built = new Map<Game, NameIndex>();
  return (game) => {
    const data = gameDataOf(ctx, game);
    if (!data.ok) {
      return data;
    }
    const index = built.get(game) ?? createNameIndex(data.value.itemNames?.() ?? []);
    built.set(game, index);
    return { ok: true, value: index };
  };
};

type ReadParts = {
  readonly reader: Reader;
  readonly names: (game: Game) => Result<NameIndex, string>;
  readonly price: PriceByName;
  /** The data folder while pictures may be kept, else null. */
  readonly keepIn: string | null;
};

/** One read's answer and, when the program gave none, why in its own words (for the log). */
type Read = { readonly answer: VisionAnswer; readonly detail?: string };

const readScreen = async (
  { reader, names, price, keepIn }: ReadParts,
  { game, cursor }: VisionRequest,
  gone: AbortSignal,
): Promise<Read> => {
  const index = names(game);
  if (!index.ok) {
    return { answer: notSureOf(game, 'off', { detail: index.error }) };
  }
  return reader.read<Read>({
    game,
    gone,
    decide: (read) => {
      if (!read.ok) {
        return { answer: notSureOf(game, read.reason), detail: read.detail };
      }
      const screen = {
        lines: screenLines(read.lines),
        panel: panelLines(read.panel, read.height),
        bands: read.bands,
        cursor,
        height: read.height,
      };
      return { answer: answerOf(game, decideScreen(game, screen, index.value), price) };
    },
    keep: keepIn === null ? null : { dataDir: keepIn, isWanted: ({ answer }) => isUnsure(answer) },
  });
};

/** Why no program runs, null when it may. */
const refusalOf = ({ enabled }: VisionSettings, program: Result<string, string>): string | null => {
  if (!enabled) {
    return 'switched off in Configure';
  }
  return program.ok ? null : program.error;
};

const partsOf = (
  ctx: Omit<BaseContext, 'settings'> & { readonly settings: VisionSettings },
  spawn: Spawn,
  exe: string,
): ReadParts => ({
  keepIn: ctx.settings.keepUnsure ? ctx.dataDir : null,
  reader: createReader({
    spawn,
    exe,
    clock: ctx.clock,
    log: {
      ...jobLogOf(ctx, { module: 'vision' }),
      error: (fields) => {
        ctx.logger.error(fields);
      },
    },
  }),
  names: namesOver(ctx),
  price: createPriceByName({
    peers: ctx.peers,
    league: (game) => ctx.leagueOf?.(game) ?? (game === 'poe2' ? ctx.poe2League() : null),
    nowMs: ctx.clock.nowMs,
  }),
});

export const visionDefinition = (seam: VisionSeam = {}): ModuleDefinition<VisionSettings> => ({
  name: 'vision',
  // The registry order only: a price is read through the peers at each use.
  dependsOn: ['ninja', 'ninja-poe1'],
  optional: true,
  settings: VisionSettingsSchema,
  register: async (ctx) => {
    await dropOldPictures(ctx, seam.pictures ?? createFsAdapter());
    const program = findProgram(ctx.binDir, seam.readFile ?? readDataFile);
    const state = { off: refusalOf(ctx.settings, program) };
    const parts = partsOf(ctx, seam.spawn ?? createNodeSpawn(), program.ok ? program.value : '');
    await registerVisionRoute(ctx.routes, async (request, gone) => {
      const { answer, ...why }: Read =
        state.off === null
          ? await readScreen(parts, request, gone)
          : { answer: notSureOf(request.game, 'off', { detail: state.off }) };
      ctx.logger.info({ ...loggedOf(answer), ...why }, 'vision.read');
      return answer;
    });
    if (state.off !== null) {
      ctx.status.off(state.off);
      return {};
    }
    const goOff = (why: string): void => {
      ctx.logger.warn({ why }, 'vision.check-failed');
      state.off = why;
      ctx.status.off(why);
    };
    // The recogniser is asked for beside the start, never before it.
    parts.reader.check().then(
      (refused) => {
        // A check ended by a read or the stop, or slow beside the rest of the start, says nothing about the program.
        if (refused !== null && refused.reason !== 'replaced' && refused.reason !== 'timed-out') {
          goOff(refused.detail);
        }
      },
      (error: unknown) => {
        goOff(error instanceof Error ? error.message : String(error));
      },
    );
    return { stop: parts.reader.stop };
  },
});

export const visionModule = defineModule(visionDefinition());
