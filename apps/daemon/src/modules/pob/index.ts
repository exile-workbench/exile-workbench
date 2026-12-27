// The pob module: Path of Building's commands over HTTP and MCP, its state, its engines ended with the daemon. Off with its reason, it answers every command `off` and stops nothing else.
import type { Game, Result } from '@exile-workbench/contracts';
import type {
  LoadedCharacter,
  PobCommand,
  PobRunAnswer,
  PobStatus,
} from '@exile-workbench/contracts/pob';
import {
  createCommandRegistry,
  createPob,
  type CommandRegistry,
  type Pob,
} from '@exile-workbench/pob';
import { createRunner, openPob, type OpenedPob } from '@exile-workbench/pob/host';
import { TRADE_HOST } from '@exile-workbench/trade';
import { defineModule, type BaseContext, type ModuleDefinition } from '../../define-module.ts';
import { createInFlight, waitWhile } from '../../in-flight.ts';
import { createDoors } from './doors.ts';
import { createFreshCharacter } from './fresh-character.ts';
import { createLoadedBuilds } from './loaded-build.ts';
import { createLoadedCharacters } from './loaded-characters.ts';
import { createMachine } from './machine.ts';
import { marketPortOf } from './market-port.ts';
import { createMcpFace } from './mcp.ts';
import { createPlayers } from './players.ts';
import { registerPobRoutes } from './routes.ts';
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

const FAULT_TEXT =
  'The command failed inside the daemon. Run it again. If it fails again, the line pob.run-failed in the daemon log (Hub, Logs) names the cause.';

type PobContext = BaseContext & { readonly settings: PobSettings };

/** What a `load` of a character tells. */
type CharacterLoading = (game: Game) => (character: LoadedCharacter) => void;

/** What the module runs, or why it runs nothing. */
type Opened = Result<
  Pick<OpenedPob, 'pob' | 'versions'> & { readonly waystone: WaystoneBench },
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

const openModule = async (
  ctx: PobContext,
  characterLoading: CharacterLoading,
  create: typeof createPob,
): Promise<Opened> => {
  const { binDir, dataDir, clock, logger, peers, settings } = ctx;
  const opened = await openPob({
    ...{ program: 'Exile Workbench', binDir, dataDir, clock, logger, characterLoading, create },
    buildsFolder: settings.buildsFolder,
    machine: createMachine(ctx),
    doors: createDoors(peers),
    market: { port: marketPortOf(ctx), site: TRADE_HOST },
  });
  if (!opened.ok) {
    return opened;
  }
  const { pob, versions, builds, engines } = opened.value;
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
  versions: OpenedPob['versions'],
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

// An added command (a plugin's) runs itself; any other goes to PoB, or answers off.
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
      ? await (seam.open?.() ?? openModule(ctx, loading, seam.create ?? createPob))
      : { ok: false, error: 'switched off in Configure' };
    // Plugins add theirs after this register; both faces read the list per call.
    const registry = createCommandRegistry();
    const fixed = seam.commands;
    const commands = fixed === undefined ? registry.listed : () => fixed;
    const run = createRunner({
      run: runOf(opened, registry),
      logger: ctx.logger,
      clock: ctx.clock,
      faultText: FAULT_TEXT,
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
      ...{ agentCommands: registry, players: createPlayers() },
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
