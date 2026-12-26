// The pob module (S40 R2, R5, R23, R24, R27): Path of Building's commands over HTTP and MCP, its state, its engines ended with the daemon. Off with its reason, it answers every command `off` and stops nothing else.
import { join } from 'node:path';
import type { Game, Result } from '@exile-workbench/contracts';
import type {
  LoadedCharacter,
  PobCommand,
  PobRunAnswer,
  PobStatus,
} from '@exile-workbench/contracts/pob';
import {
  createCommandRegistry,
  createNodeStart,
  createPob,
  createPool,
  createStores,
  guardedPool,
  readReferences,
  rememberingPool,
  type CommandRegistry,
  type Pob,
} from '@exile-workbench/pob';
import { createFsAdapter, describeFsError, readDataFile } from '../../adapters/fs.ts';
import { defineModule, type BaseContext, type ModuleDefinition } from '../../define-module.ts';
import { createInFlight, waitWhile } from '../../in-flight.ts';
import { readPobPlace, whyMoved, type PobPlace } from '../../pob-place.ts';
import { createDoors } from './doors.ts';
import { createFreshCharacter } from './fresh-character.ts';
import { createLoadedBuilds } from './loaded-build.ts';
import { createLoadedCharacters } from './loaded-characters.ts';
import { createMachine } from './machine.ts';
import { marketOf } from './market.ts';
import { createMcpFace } from './mcp.ts';
import { registerPobRoutes } from './routes.ts';
import { createRunner } from './runner.ts';
import { PobSettingsSchema, type PobSettings } from './settings.ts';
import {
  createDangersAsk,
  createMeasuredOn,
  DANGERS_OFF,
  type AskDangers,
} from './waystone-dangers.ts';
import {
  createWaystoneAsk,
  measureOver,
  WAYSTONE_OFF,
  type AskWaystone,
  type WaystoneBench,
  type WaystoneParts,
} from './waystone.ts';

/** The engine child's entry beside daemon.mjs (tsdown.config.ts). */
const ENGINE_ENTRY = 'pob-engine.mjs';

/** Enough of the clock's 32 hex digits to never meet again, short enough to be written by hand. */
const RUN_ID_LENGTH = 12;

/** The build each engine proves itself on, beside the engine's Lua files (S41 R3). */
const REFERENCES = ['lua', 'reference'] as const;

type PobContext = BaseContext & { readonly settings: PobSettings };

/** What a `load` of a character tells (S48 R30, R36). */
type CharacterLoading = (game: Game) => (character: LoadedCharacter) => void;

/** What the module runs, or why it runs nothing. */
type Opened = Result<
  {
    readonly pob: Pob;
    readonly versions: PobPlace['versions'];
    readonly waystone: WaystoneBench;
  },
  string
>;

/** The test seam. Absent in production. */
type PobSeam = {
  /** A Pob with no disk and no engine behind it. */
  readonly open?: () => Promise<Opened>;
  readonly commands?: readonly PobCommand[];
  /** Makes the Pob of the opened module: a test plays its engines and doors. */
  readonly create?: typeof createPob;
};

type References = ReturnType<typeof readReferences>;

const referencesIn = (binDir: string): Result<References, string> => {
  const textOf = (file: string): string => {
    const read = readDataFile(join(binDir, ...REFERENCES, file));
    if (!read.ok) {
      throw new Error(`${file} cannot be read`);
    }
    return new TextDecoder().decode(read.value);
  };
  let found: Result<References, string>;
  try {
    found = { ok: true, value: readReferences(textOf) };
  } catch (error) {
    const why = error instanceof Error ? error.message : String(error);
    found = {
      ok: false,
      error: `the builds the engines prove themselves on are not whole: ${why}`,
    };
  }
  return found;
};

const foldersOf = ({ poe1, poe2 }: PobSettings['buildsFolder']) => ({
  poe1: poe1 === '' ? null : poe1,
  poe2: poe2 === '' ? null : poe2,
});

/** Ends the replaces a stop left open (S43 R29). A disk that fails now stops no command: the next save of the file tries again. */
const finishSaves = async (
  saves: ReturnType<typeof createStores>['saves'],
  logger: PobContext['logger'],
): Promise<void> => {
  try {
    const { finished, waiting, broken } = await saves.start();
    if (finished.length + waiting.length + broken.length > 0) {
      logger.warn(
        { finished: finished.length, waiting: waiting.length, broken: broken.length },
        'pob.saves-finished',
      );
    }
  } catch (error) {
    logger.warn({ reason: describeFsError(error) }, 'pob.saves-not-read');
  }
};

const logOf = ({ logger }: PobContext) => ({
  warn: (fields: object) => {
    logger.warn(fields);
  },
  info: (fields: object) => {
    logger.info(fields);
  },
});

const enginesOf = (
  ctx: PobContext,
  places: { readonly dirs: PobPlace['dirs']; readonly references: References },
): ReturnType<typeof createPool> =>
  rememberingPool(
    createPool({
      start: createNodeStart(join(ctx.binDir, ENGINE_ENTRY)),
      clock: ctx.clock,
      log: logOf(ctx),
      machine: createMachine(ctx),
      ...places,
    }),
    ctx.clock,
  );

const openPob = async (
  ctx: PobContext,
  characterLoading: CharacterLoading,
  create: typeof createPob,
): Promise<Opened> => {
  const files = createFsAdapter();
  const place = await readPobPlace(ctx.binDir, files);
  if (!place.ok) {
    return place;
  }
  const references = referencesIn(ctx.binDir);
  if (!references.ok) {
    return references;
  }
  const moved = async (game: Game): Promise<string | null> => whyMoved(game, place.value, files);
  const [poe1, poe2] = await Promise.all([moved('poe1'), moved('poe2')]);
  if (poe1 !== null && poe2 !== null) {
    return { ok: false, error: `${poe1}; ${poe2}` };
  }
  if (poe1 !== null || poe2 !== null) {
    ctx.logger.warn({ reason: poe1 ?? poe2 }, 'pob.game-off');
  }
  const { dirs, versions } = place.value;
  const { clock } = ctx;
  const log = logOf(ctx);
  const stores = createStores({
    ...{ files, dataDir: ctx.dataDir, clock, log, wait: async (ms) => clock.sleep(ms) },
    buildsFolders: foldersOf(ctx.settings.buildsFolder),
  });
  await finishSaves(stores.saves, ctx.logger);
  const engines = guardedPool(enginesOf(ctx, { dirs, references: references.value }), moved);
  const pob = create({
    ...stores,
    doors: createDoors(ctx.peers),
    characterLoading,
    market: marketOf(ctx, { files, dirs }),
    engines,
    versions,
    clock,
    log,
    newRunId: () => `r${clock.runId().slice(0, RUN_ID_LENGTH)}`,
  });
  const { builds } = stores;
  const waystone = {
    ...{ builds, measure: measureOver({ engines, builds }) },
    pin: versions.poe2.commit,
  };
  return { ok: true, value: { pob, versions, waystone } };
};

type Off = Extract<PobRunAnswer, { readonly ok: false }>;

const offAnswer = (reason: string): Off => ({ ok: false, code: 'off', message: reason });

type LastDeath = ReturnType<Pob['state']>['engines']['lastDeath'];

// The engines count on the monotonic clock, the answer shows the wall's.
const onTheWall = (death: LastDeath, clock: BaseContext['clock']): PobStatus['lastDeath'] =>
  death === null
    ? null
    : {
        atMs: Math.round(clock.nowMs() - (clock.monoMs() - death.atMonoMs)),
        game: death.game,
        reason: death.reason,
      };

/** From memory, so null until a command read the builds folder. */
const statusOf = (
  { engines, builds, runs, kept }: ReturnType<Pob['state']>,
  versions: PobPlace['versions'],
  clock: BaseContext['clock'],
): PobStatus => ({
  engines: engines.alive,
  builds: builds?.held ?? null,
  brokenFiles:
    builds === null ? null : [...builds.broken.map(({ file }) => file), ...(kept?.broken ?? [])],
  ...(builds === null ? {} : { brokenItems: builds.brokenItems.map(({ file }) => file) }),
  commits: { poe1: versions.poe1.commit, poe2: versions.poe2.commit },
  lastDeath: onTheWall(engines.lastDeath, clock),
  ...(engines.cap === undefined ? {} : { cap: engines.cap }),
  runs,
  ...(kept === null ? {} : { lines: kept.lines, saves: kept.records, copies: kept.copies }),
});

type RunCommand = Parameters<typeof createRunner>[0]['run'];

// S48 R24: an added command (a plugin's) runs itself; any other goes to PoB, or answers off.
const runOf = (opened: Opened, registry: CommandRegistry): RunCommand => {
  const pobRun: RunCommand = opened.ok
    ? opened.value.pob.run
    : async () => Promise.resolve(offAnswer(opened.error));
  return async (name, args, signal) =>
    (await registry.added(name)?.run(args, signal)) ?? pobRun(name, args, signal);
};

type WaystoneAsks = { readonly waystone: AskWaystone; readonly dangers: AskDangers };

const waystoneAsks = (opened: Opened, ctx: PobContext, stopping: AbortSignal): WaystoneAsks => {
  if (!opened.ok) {
    return {
      waystone: async () => Promise.resolve(WAYSTONE_OFF),
      dangers: async () => Promise.resolve(DANGERS_OFF),
    };
  }
  const { pob, waystone } = opened.value;
  const { clock, logger, peers } = ctx;
  const { sleep } = clock;
  const copied = createInFlight();
  const measuredOn = createMeasuredOn();
  const isBusy = (): boolean => copied.any() || peers.pricing?.() === true;
  const refreshOf = createFreshCharacter({
    ...{ clock, logger, stopping },
    characters: createDoors(peers).characters,
    refresh: async (name, signal) => {
      const idle = async (gone: AbortSignal): Promise<void> => waitWhile(isBusy, sleep, gone);
      const done = await pob.refreshCharacter({ name, idle }, signal);
      if (done.ok) {
        const { older, dropOlder } = done.value;
        // Beside the import, which is over: the next one drops what a failure leaves.
        waitWhile(() => measuredOn.any(older), sleep, stopping)
          .then(dropOlder)
          .catch(() => {
            logger.info('pob.older-imports-kept');
          });
      }
      return done;
    },
    seen: () => peers.characters?.('poe2') ?? [],
    league: ctx.poe2League,
  });
  const parts: WaystoneParts = {
    ...{ builds: waystone.builds, pin: waystone.pin },
    measure: async (asked, signal) =>
      measuredOn.during(asked.buildId, async () => waystone.measure(asked, signal)),
    refreshOf,
  };
  const ask = createWaystoneAsk(parts, logger);
  return {
    waystone: async (itemText, gone) => copied.during(async () => ask(itemText, gone)),
    dangers: createDangersAsk({ ...parts, isBusy, sleep, measuredOn, stopping }, logger),
  };
};

export const pobDefinition = (seam: PobSeam = {}): ModuleDefinition<PobSettings> => ({
  name: 'pob',
  dependsOn: [],
  optional: true,
  settings: PobSettingsSchema,
  register: async (ctx) => {
    const kept = {
      meta: ctx.store.meta,
      warn: (fields: object, line: string) => {
        ctx.logger.warn(fields, line);
      },
    };
    const builds = createLoadedBuilds(kept);
    const characters = createLoadedCharacters(kept);
    const loading: CharacterLoading = (game) => {
      const tellBuild = builds.loading(game);
      const tellCharacter = characters.loading(game);
      return (character) => {
        tellBuild(character.build);
        tellCharacter(character);
      };
    };
    const opened: Opened = ctx.settings.enabled
      ? await (seam.open?.() ?? openPob(ctx, loading, seam.create ?? createPob))
      : { ok: false, error: 'switched off in Configure' };
    // S48 R24: plugins add theirs after this register; both faces read the list per call.
    const registry = createCommandRegistry();
    const fixed = seam.commands;
    const commands = fixed === undefined ? registry.listed : () => fixed;
    const run = createRunner({
      run: runOf(opened, registry),
      logger: ctx.logger,
      clock: ctx.clock,
    });
    const { version } = ctx.daemon.view();
    const mcp = createMcpFace({ commands, run, version, logger: ctx.logger });
    const status = (): PobStatus | Off =>
      opened.ok
        ? statusOf(opened.value.pob.state(), opened.value.versions, ctx.clock)
        : offAnswer(opened.error);
    const stopping = new AbortController();
    const asks = waystoneAsks(opened, ctx, stopping.signal);
    await registerPobRoutes(ctx.routes, { commands, status, run, mcp, ...asks });
    const provides = {
      agentCommands: registry,
      loadedBuild: builds.of,
      loadedCharacters: characters.of,
    };
    if (!opened.ok) {
      ctx.status.off(opened.error);
      return { provides };
    }
    const { pob } = opened.value;
    const stop = async (): Promise<void> => {
      stopping.abort();
      await pob.stop();
    };
    return { stop, provides: { ...provides, followsPlayed: true } };
  },
});

export const pobModule = defineModule(pobDefinition());
