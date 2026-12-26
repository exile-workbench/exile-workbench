// The composition root (ADR-0003, S7 R2, R3, R7-R9): the start steps in their binding order, the module registry run, the stop path and the fatal path.
import type { FastifyInstance } from 'fastify';
import type { Pricing, Store } from '@exile-workbench/store';
import type { JobRegistry } from '@exile-workbench/workers';
import {
  createKoffiDpapi,
  createOwnTransport,
  type createGlobalHttp,
  type Dpapi,
} from '@exile-workbench/trade';
import { createClock, type Clock } from './adapters/clock.ts';
import { createFsAdapter } from './adapters/fs.ts';
import { createDaemonView, keepHealthParts } from './daemon-view.ts';
import type { BaseContext, DaemonModule, Peers } from './define-module.ts';
import { createServer } from './http/server.ts';
import { createLogger, type DaemonLog } from './log/logger.ts';
import { registerModules, type RegistryRow } from './modules.ts';
import { openPaths, registerPluginAssets, type PluginAssets } from './modules/hub/index.ts';
import { addPluginScreens, readHubAssets } from './compose-plugin-hub.ts';
import { ensureDataDir, findRepoRoot } from './start/data-dir.ts';
import {
  parseFlags,
  resolvePort,
  startError,
  type StartError,
  type StartStep,
} from './start/flags.ts';
import {
  createStoreLog,
  openStateStores,
  readSettings,
  storeForOf,
  settingsSchemasOf,
  type Settings,
} from './start/store.ts';
import { attachPlugins, startPlugins } from './start/plugin-parts.ts';
import { pluginCounts } from './start/plugin-rows.ts';
import { discoverPlugins, type FoundPlugin, type LoadedPlugins } from './start/plugins.ts';
import { crashNoteFor, runPluginStep, startingPlugins } from './compose-plugins.ts';
import { writePlace } from './start/place.ts';
import { installProcessHooks, toError } from './start/process-hooks.ts';
import { createTokenDeps, loadOrCreateToken } from './start/token.ts';
import { installTraffic } from './start/traffic.ts';
import { loadGamesData, type GameDataFiles } from './start/game-data.ts';
import { prepareHub } from './start/hub-build.ts';
import { composeTrade } from './compose-trade.ts';
import { createLife, messageOf, type Io, type Life } from './compose-life.ts';
import { liveTradeReadsOf, type ComposedTradeOptions } from './start/trade.ts';
import type { TradeInputs } from './trade-context.ts';

/** The fetch-shaped function the own transport sends through (S3 R24): the global fetch in main.ts. */
type HttpFn = ReturnType<typeof createGlobalHttp>;

export type RunOptions = {
  readonly argv: readonly string[];
  readonly localAppData: string | undefined;
  /** The entry file's folder: the repo root is looked up from here (R1). */
  readonly mainDir: string;
  readonly modules: readonly DaemonModule[];
  readonly build: { readonly version: string; readonly revision: string };
  readonly io: Io;
  /** S2 R28: the transports the root starts with. */
  readonly trade: Omit<TradeInputs, 'ninja' | 'local'>;
  /** S3: the http the own transport sends through. */
  readonly http: HttpFn;
  readonly gameData: GameDataFiles;
  /** S9 R18, R33: the read worker entry handed to the store; none = reads in-thread. */
  readonly readWorkerUrl?: URL;
  /** S14 R2: the Hub build folder, `<mainDir>/hub/` in the bundle, `apps/daemon/hub/dist/` in a source run. */
  readonly hubDir: string;
  /** S48, test seams: how a plugin's entry is imported, and the DPAPI of the session stores. Absent = the runtime's own. */
  readonly plugins?: { readonly importModule?: (url: string) => Promise<unknown> };
  readonly dpapi?: () => Dpapi;
};

const HOST = '127.0.0.1';

const failed = <T>(error: StartError): StartStep<T> => ({ ok: false, error });

/** The store part of every module's context: the opened store's meta, archive, ninja passes, the two pricing calls, health and the jobs queries, and nothing else of it. */
export const moduleStoreOf = (
  parts: Omit<BaseContext['store'], 'pricing'> & { readonly pricing: Pricing },
): BaseContext['store'] => ({
  meta: parts.meta,
  archive: parts.archive,
  ninja: parts.ninja,
  pricing: {
    recordAsk: parts.pricing.recordAsk,
    cachedAnswer: parts.pricing.cachedAnswer,
    checksByIds: parts.pricing.checksByIds,
    recordMarketWatchRun: parts.pricing.recordMarketWatchRun,
  },
  health: parts.health,
  jobs: parts.jobs,
  shopWatch: parts.shopWatch,
  marketWatch: parts.marketWatch,
  liquidity: parts.liquidity,
  reads: parts.reads,
  salesWatch: parts.salesWatch,
  scanner: parts.scanner,
  stash: parts.stash,
  agent: parts.agent,
  builds: parts.builds,
});

type Opened = {
  readonly options: RunOptions;
  readonly dataDir: string;
  /** S5: the opened store, its close already on the close stack. */
  readonly store: Store;
  /** S25 R6: state-poe1.db on the PoE2 store's lock, its close after PoE2's on the stack; null when its open failed. */
  readonly poe1: Store | null;
  readonly life: Life;
  readonly clock: Clock;
  readonly startedMono: number;
  readonly token: string;
  readonly log: DaemonLog;
  readonly settings: Settings;
  readonly port: number;
  /** S48 R21: --no-plugins on the command line. */
  readonly noPlugins: boolean;
};

const bind = async (app: FastifyInstance, port: number): Promise<StartStep<number>> => {
  const at = `${HOST}:${String(port)}`;
  try {
    await app.listen({ host: HOST, port });
  } catch (error) {
    const inUse = error instanceof Error && 'code' in error && error.code === 'EADDRINUSE';
    return inUse ? startError('port-in-use', at) : startError('bind', `${at}: ${messageOf(error)}`);
  }
  const address = app.server.address();
  return typeof address === 'object' && address !== null
    ? { ok: true, value: address.port }
    : startError('bind', `${at}: no bound address`);
};

// The parts every module's context shares: the trade part, the store part per game, the one GameData, the configured leagues and the own accounts.
const sharedParts = async (opened: Opened, local: ComposedTradeOptions['local']) => {
  const section = opened.settings.modules.get('trade');
  const store = moduleStoreOf(opened.store);
  return {
    trade: composeTrade({
      inputs: opened.options.trade,
      clock: opened.clock,
      dataDir: opened.dataDir,
      section,
      version: opened.options.build.version,
      http: opened.options.http,
      dpapi: opened.options.dpapi ?? createKoffiDpapi,
      ...(local === undefined ? {} : { local }),
    }),
    store,
    storeFor: storeForOf(store, opened.poe1 === null ? null : moduleStoreOf(opened.poe1)),
    ...(await loadGamesData(opened.options.gameData, opened.log.logger)),
    // S25 R8a: the leagues read the published section per call, so a switch applies with no restart.
    ...liveTradeReadsOf(() => opened.store.settings.read()['trade'], opened.log.logger),
  };
};

// S14 R2, R6: the Hub's listing first, then the server whose guards take its open set, on the close stack with its traffic.
const openServer = async (opened: Opened, assets: PluginAssets) => {
  const { options, life, clock, log } = opened;
  const { hubBuild, hub } = await prepareHub(options.hubDir, clock, log.logger);
  // S48 D-S48-8: the plugins' Hub files join the open set before the guards take it.
  const open = new Set([...openPaths(hubBuild.ok ? hubBuild.value : null), ...assets.files.keys()]);
  const app = createServer({
    port: opened.port,
    token: opened.token,
    logger: log.logger,
    open: (method, url) => method === 'GET' && url !== undefined && open.has(url),
  });
  life.push({ what: 'server', close: async () => app.close() });
  life.attach({ traffic: installTraffic(app, life.isStopping, clock.sleep) });
  registerPluginAssets(app, assets);
  return { app, hubBuild, hub };
};

// S48 R4, S27 R6: before the trade context, the transports' stop on the close stack under every module's and the server's.
const loadPlugins = async (opened: Opened, found: readonly FoundPlugin[]) => {
  const { options, life, clock, log, dataDir, settings, store, noPlugins } = opened;
  const enabled = await startingPlugins({
    dataDir,
    settings: store.settings,
    noPlugins,
    log: log.logger,
  });
  // R17: attached before the first import, so a fault inside the load window names the plugins it reached.
  const started: string[] = [];
  life.attach({
    crashNote: crashNoteFor({
      dataDir,
      clock,
      startedMono: opened.startedMono,
      loaded: () => started,
    }),
  });
  const loaded = await startPlugins(
    {
      dataDir,
      clock,
      log: log.logger,
      section: settings.modules.get('trade'),
      version: options.build.version,
      dpapi: options.dpapi ?? createKoffiDpapi,
      ownTransport: createOwnTransport,
      importModule: options.plugins?.importModule,
      onImport: (name) => {
        started.push(name);
      },
      onStop: life.push,
    },
    found,
    enabled,
  );
  return loaded;
};

type ContextParts = {
  readonly app: FastifyInstance;
  readonly shared: Awaited<ReturnType<typeof sharedParts>>;
  readonly hubBuild: Awaited<ReturnType<typeof openServer>>['hubBuild'];
  readonly hub: Awaited<ReturnType<typeof openServer>>['hub'];
  readonly view: BaseContext['daemon']['view'];
};

// Each built-in module's context over the shared parts.
const moduleContextOf = (opened: Opened, parts: ContextParts) => {
  const { options, clock, log, life } = opened;
  const { app, shared, hubBuild, hub, view } = parts;
  // S16 R2: one reader over the published file for every module, S5's update only for `settings`.
  const settingsFile = {
    read: opened.store.settings.read,
    schemas: settingsSchemasOf(options.modules),
  };
  const writer = { ...settingsFile, update: opened.store.settings.update };
  return (name: string) => ({
    name,
    routes: app,
    logger: log.logger.child({ module: name }),
    clock,
    dataDir: opened.dataDir,
    binDir: options.mainDir, // S10 R5, S9 R46: `dist/` in the bundle, ew-backup.exe beside daemon.mjs
    ...shared,
    hubBuild,
    // D-S14-X3: only the hub module reads the token and the root bus.
    hubHost: name === 'hub' ? { token: opened.token, bus: hub.bus } : null,
    settingsFile: name === 'settings' ? writer : settingsFile,
    daemon: { view, stop: life.stop },
  });
};

type After = { registry: () => JobRegistry | null; peers: Peers | null };

// D-S48-8: the plugin step between the modules' register and bind, over what the modules handed back.
const runPlugins = async (
  { clock, log, life, store, dataDir }: Opened,
  parts: Pick<ContextParts, 'app' | 'shared' | 'hub'> & {
    readonly plugins: LoadedPlugins;
    readonly rows: readonly RegistryRow[];
    readonly after: After;
    readonly assets: PluginAssets;
  },
): Promise<void> =>
  runPluginStep({
    entries: parts.plugins.entries,
    rows: parts.rows,
    app: parts.app,
    logger: log.logger,
    clock,
    store: parts.shared.store,
    bus: parts.hub.bus,
    registry: () => parts.after.registry(),
    families: parts.shared.trade.families ?? null,
    commands: () => parts.after.peers?.agentCommands ?? null,
    peers: () => parts.after.peers,
    holds: parts.plugins.holds,
    settings: store.settings.read,
    onStop: life.push,
    pages: parts.assets.pages,
    urlOf: parts.assets.urlOf,
    dataDir,
  });

const startingRows = (modules: readonly DaemonModule[]): RegistryRow[] =>
  modules.map((m) => ({ name: m.name, state: 'starting', error: null }));

// Modules' register, bind, ready (R2, R7).
const serve = async (opened: Opened): Promise<StartStep<undefined>> => {
  const { options, life, clock, log } = opened;
  // D-S48-8: the manifests are read once, before the server exists.
  const found = await discoverPlugins(opened.dataDir, new Set(options.modules.map((m) => m.name)));
  const plugins = await loadPlugins(opened, found);
  const assets = await readHubAssets(plugins.entries, log.logger);
  const { app, hubBuild, hub } = await openServer(opened, assets);
  const state = { ready: false, port: opened.port };
  const rows = startingRows(options.modules);
  const shared = await sharedParts(opened, plugins);
  const view = createDaemonView({
    build: options.build,
    clock,
    startedMono: opened.startedMono,
    state,
    rows,
    ...keepHealthParts(opened, { setTimer: clock.setTimer, log: log.logger }, life.push),
    pluginCounts: () => pluginCounts(plugins.entries),
  });
  const after: After = { registry: () => null, peers: null };
  const registered = await registerModules({
    modules: options.modules,
    rows,
    contextFor: moduleContextOf(opened, { app, shared, hubBuild, hub, view }),
    hub,
    settingsFor: (name) => opened.settings.modules.get(name),
    onStop: (name, stop) => {
      life.push({ what: `module ${name}`, close: stop });
    },
    onRegistered: (peers, registry) => {
      attachPlugins(plugins, shared.trade.transports, peers);
      after.registry = registry;
      after.peers = peers;
    },
  });
  if (!registered.ok) {
    return registered;
  }
  await runPlugins(opened, { app, shared, hub, plugins, rows, after, assets });
  addPluginScreens(hub.registry, {
    entries: plugins.entries,
    pages: assets.pages,
    logger: log.logger,
  });
  // S14 R8, D-S48-8: no screen after this point.
  hub.registry.close();
  const bound = await bind(app, opened.port);
  if (!bound.ok) {
    return failed(bound.error);
  }
  state.port = bound.value;
  state.ready = true;
  log.logger.info({ port: bound.value }, 'ready');
  options.io.stdout(`daemon.ready: ${HOST}:${String(bound.value)}\n`);
  return { ok: true, value: undefined };
};

type StartDeps = { readonly clock: Clock; readonly life: Life; readonly startedMono: number };

// Flags, dataDir, settings read, store open (its lock first), token, then serve (R2).
const start = async (options: RunOptions, deps: StartDeps): Promise<StartStep<undefined>> => {
  const fs = createFsAdapter();
  const repoRoot = await findRepoRoot(options.mainDir, fs);
  const flags = parseFlags({
    argv: options.argv,
    localAppData: options.localAppData,
    repoRoot,
    fs,
  });
  if (!flags.ok) {
    return failed(flags.error);
  }
  const dataDir = await ensureDataDir(flags.value.dataDir, fs);
  if (!dataDir.ok) {
    return failed(dataDir.error);
  }
  // S5 R22: the store reads settings.json inside its open, after daemon.lock (S5 R2).
  const storeLog = createStoreLog();
  // S25 R6, R9: PoE2's file, then PoE1's on its lock, each close on the stack as it opens (so PoE1 closes first).
  const stores = await openStateStores(
    {
      dataDir: dataDir.value,
      clock: deps.clock,
      modules: options.modules,
      log: storeLog,
      ...(options.readWorkerUrl === undefined ? {} : { readWorkerUrl: options.readWorkerUrl }),
    },
    deps.life.push,
  );
  if (!stores.ok) {
    return failed(stores.error);
  }
  const settings = readSettings(dataDir.value, stores.value.poe2.settings.read(), options.modules);
  if (!settings.ok) {
    return failed(settings.error);
  }
  await writePlace(dataDir.value, options.mainDir, { fs, warn: storeLog.logger.warn });
  const token = await loadOrCreateToken(dataDir.value, createTokenDeps());
  if (!token.ok) {
    return failed(token.error);
  }
  const log = createLogger({
    dataDir: dataDir.value,
    token: token.value,
    level: flags.value.logLevel,
    clock: deps.clock,
  });
  deps.life.attach({ log });
  storeLog.attach(log.logger.child({ part: 'store' }));
  return serve({
    ...deps,
    options,
    dataDir: dataDir.value,
    store: stores.value.poe2,
    poe1: stores.value.poe1,
    token: token.value,
    log,
    settings: settings.value,
    port: resolvePort({ flag: flags.value.port, setting: settings.value.port }),
    noPlugins: flags.value.noPlugins,
  });
};

/** Runs the daemon to its end and returns the exit code for the entry (TS-MOD-21). */
export const runMain = async (options: RunOptions): Promise<number> => {
  const clock = createClock();
  const startedMono = clock.monoMs();
  const life = createLife(options.io, clock.sleep);
  installProcessHooks(process, life);
  const begin = async (): Promise<number> => {
    try {
      const started = await start(options, { clock, life, startedMono });
      if (started.ok) {
        return await life.exited;
      }
      options.io.stderr(`daemon.${started.error.reason}: ${started.error.detail}\n`);
      await life.closeAll();
      life.finish(1);
      return 1;
    } catch (error) {
      life.fatal(toError(error));
      return await life.exited;
    }
  };
  return Promise.race([life.exited, begin()]);
};
