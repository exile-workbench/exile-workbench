// defineModule (ADR-0003): the one shape of a daemon module, the context the composition root hands its register, and what a module gives back.
import type { FastifyBaseLogger, FastifyInstance } from 'fastify';
import type { z } from 'zod';
import type {
  AgentBuildsAnswer,
  AgentBuildSiteQuery,
  AgentBuildsQuery,
  BankIdentitiesAnswer,
  BankStatus,
  ContractViolation,
  Family,
  Game,
  GggSchemaName,
  LeagueId,
  LeagueWatches,
  ModuleState,
  Result,
  Status,
  StatusAgent,
  WorkerStatus,
} from '@exile-workbench/contracts';
import type { GameData } from '@exile-workbench/game-data';
import type {
  GameCharacter,
  LoadedBuild,
  LoadedCharacter,
  MetPlayer,
  PlayerAsk,
} from '@exile-workbench/contracts/pob';
import type {
  PluginLeagues,
  PluginUniquePrice,
  PluginUniquePrices,
} from '@exile-workbench/plugin-api';
import type { CommandRegistry } from '@exile-workbench/pob';
import type {
  FallbackRates,
  LiquidityView,
  NinjaView,
  priceExchange,
  rateTableOf,
  toAgentRates,
  Poe1Pass,
} from '@exile-workbench/pricing';
import type {
  AgentStore,
  Archive,
  BuildsStore,
  JobsStore,
  MarketWatchStore,
  Meta,
  NinjaStore,
  Pricing,
  SalesWatchPeer,
  SalesWatchStore,
  ScannerStore,
  SettingsDoc,
  SettingsError,
  ShopWatchPeer,
  ShopWatchStore,
  StashStore,
  Store,
} from '@exile-workbench/store';
import type {
  AgentAnswer,
  AgentPriceDeps,
  Bank,
  BuildSiteOutcome,
  BuildSiteTransportOptions,
  CheckedBank,
  OAuthCall,
  readAgentItemFilters,
  readAgentNinja,
  readAgentRates,
  runAgentCharacter,
  runAgentCharacters,
  runAgentPrice,
  runAgentSearch,
  SessionStore,
  Trade2Client,
  TradeClientOf,
  TradeTransport,
  TransportChooser,
  FamilyTable,
} from '@exile-workbench/trade';
import type { JobRegistry } from '@exile-workbench/workers';
import type { Clock } from './adapters/clock.ts';
import type { Bus, BusContext } from './bus.ts';
import type { JobsContext } from './jobs-context.ts';
import type { HubContext } from './screens-registry.ts';
import type { HubBuild } from './start/hub-build.ts';

/** A link's transport, by the link's host and where a redirect of it may lead. */
export type BuildSiteTransportOf = (
  host: BuildSiteTransportOptions['host'],
  follow: BuildSiteTransportOptions['follow'],
) => TradeTransport;

/** The trade part of the context: every transport the root built. */
export type TradeContext = {
  readonly transports: readonly TradeTransport[];
  /** The session file store over the data folder, null when DPAPI did not load. */
  readonly session: SessionStore | null;
  /** Why no own transport was built (a bad or missing contact, no DPAPI), null when it was. */
  readonly ownError: string | null;
  /** The poe.ninja transport, never in `transports`. Null = none built (no contact). */
  readonly ninja: TradeTransport | null;
  /** The transport to GGG's CDN (the exchange digest). Optional in the type only: absent = none built. */
  readonly cdn?: TradeTransport | null;
  /** One PoE2 character call's OAuth transport, home's identity. Null or absent = no own transport. */
  readonly oauth?: ((call: OAuthCall) => TradeTransport) | null;
  /** The transport to one host of the build-site table, for one link. Null or absent = none built (no contact). */
  readonly buildSite?: BuildSiteTransportOf | null;
  /** The bank's families, the plugin ones declared at start. Optional in the type only: the root always sets it. */
  readonly families?: FamilyTable;
  /** The local modules. Optional in the type only: the root always sets it, a reader treats an absent one as no module. */
  readonly local?: {
    readonly rows: () => readonly BankIdentitiesAnswer['modules'][number][];
    readonly moduleOf: (id: string) => string | null;
    /** The ready modules' choosers combined, null with none. */
    readonly chooser: TransportChooser | null;
  };
};

/** The ninja module's functions: its view, the pricing run reads over it and the pass age /status shows. */
type NinjaPeer = {
  readonly view: (league: LeagueId | null) => NinjaView;
  readonly rateTableOf: typeof rateTableOf;
  readonly priceExchange: typeof priceExchange;
  readonly toAgentRates: typeof toAgentRates;
  /** The monotonic interest time since the newest stored pass, null when not of interest. */
  readonly passAgeMs: () => number | null;
  /** The served row's age when it read a unique type, null otherwise; from memory, no interest mark. */
  readonly uniquesAgeMs: () => number | null;
};

/** The trade module's status part: the contract's session boolean and the archive flag. The off reason is the module row's error. */
export type TradeStatusPart = {
  readonly session: boolean;
  readonly archiveDegraded: boolean;
  /** Set only when a cookie is stored and a game's client saw it refused on its last use. */
  readonly sessionRefused?: true;
};

/** The game presence as /status shows it. */
export type GameView = Status['game'];

/** One row of /status.modules. */
export type ModuleRow = {
  readonly name: string;
  readonly state: ModuleState;
  readonly error: string | null;
};

/** What the daemon knows of itself, read by the status module at each request. */
export type DaemonView = {
  readonly version: string;
  readonly revision: string;
  readonly port: number;
  readonly uptimeMs: number;
  readonly ready: boolean;
  readonly store: Status['store'];
  /** The PoE1 store's health, null when its open failed. Optional in the type: the root always sets it. */
  readonly storePoe1?: Status['store'];
  /** The plugins' counts. Optional in the type: the root always sets it. */
  readonly plugins?: Status['plugins'];
  readonly modules: readonly ModuleRow[];
};

/** Why the daemon stops: POST /shutdown, a signal or POST /restart (the Hub's restart). */
export type StopReason = 'shutdown' | 'signal' | 'restart';

/** A unique's stored price asked with a base: `offBase` = it has no line of that base, so the price is another's. */
export type UniquePrice = PluginUniquePrice & { readonly offBase?: true };
type ReadyUniquePrices = Extract<PluginUniquePrices, { readonly state: 'ready' }>;
/** What a plugin gets, each price with its mark. */
export type UniquePrices =
  | Exclude<PluginUniquePrices, ReadyUniquePrices>
  | (Omit<ReadyUniquePrices, 'prices'> & {
      readonly prices: Readonly<Record<string, UniquePrice | null>>;
    });

/** A door's entry without its deps: the request and the caller's signal to the outcome before HTTP. */
type AgentDoorCall<Run extends (deps: never, request: never, signal: AbortSignal) => unknown> = (
  request: Parameters<Run>[1],
  signal: AbortSignal,
) => ReturnType<Run>;

/** What a store has of a player, null for one that is absent or switched off, or why it could not be read. */
export type ReadPlayer = (ask: PlayerAsk) => Result<MetPlayer | null, string>;

/** The narrow functions one module offers another; the composition root adapts them (modules.md). */
export type Peers = {
  /** The pob module's command list, plugins add theirs at start. Provided by the pob module. */
  readonly agentCommands?: CommandRegistry;
  readonly game: () => GameView;
  /** Counts one GGG answer that failed its schema in the status module's ledger. */
  readonly recordViolation: (
    schema: GggSchemaName,
    violation: ContractViolation,
    family: Family,
  ) => void;
  /** The bank module's status, null while no bank runs. */
  readonly bankStatus: () => BankStatus | null;
  /** The bank's acquire. Absent = no bank registered: a consumer answers `{ kind: 'stopped' }`. */
  readonly bankAcquire?: Bank['acquire'];
  /** The bank's observe. Absent = no bank registered. */
  readonly bankObserve?: Bank['observe'];
  /** The bank's estimate and an identity's status. Absent = no bank registered. */
  readonly bankEstimate?: Bank['estimate'];
  readonly bankStatusOf?: Bank['statusOf'];
  /** Keeps the default identity's reserved background search for these origins. Absent = no bank registered. */
  readonly bankKeepSearch?: (origins: readonly string[]) => void;
  /** An identity's stored session changed, the families GGG refused on it may send again. Absent = no bank registered. */
  readonly bankCredentialChanged?: (identity: string) => void;
  /** A person restored access to one refused family of one origin. Absent = no bank registered. */
  readonly bankAccessRestored?: CheckedBank['accessRestored'];
  /** The trade module's status part. Absent = no trade module: /status.session reads false. */
  readonly tradeStatus?: () => TradeStatusPart;
  /** The trade2 client facade, for the pricing run and the served-from-memory test. */
  readonly trade2?: Trade2Client;
  /**
   * The client of a game over the one bank, guard, session and own transport: poe2 = `trade2`, poe1 only while
   * `storeFor('poe1')` is Ok. Absent = no trade module (or it is off).
   */
  readonly tradeFor?: <G extends Game>(game: G) => TradeClientOf<G> | undefined;
  /** GGG's last `x-rate-limit-*` headers per family on the own identity (the trade-proxy hands them to EE2). */
  readonly tradeRateHeaders?: (family: Family) => Readonly<Record<string, string>>;
  /** The ninja module's functions. Absent = no ninja module: /status.ninja reads null. */
  readonly ninja?: NinjaPeer;
  /** The background jobs' rows. Absent = no job runs: /status.workers reads empty. */
  readonly workers?: () => readonly WorkerStatus[];
  /** The user's PoE2 shop. Absent = no shop-watch module. */
  readonly shopWatch?: ShopWatchPeer;
  /** The one sold rule over the sales ledger. Absent = no sales-watch module. */
  readonly salesWatch?: SalesWatchPeer;
  /** The shop of a game: poe2 = `shopWatch`, poe1 the PoE1 job's, undefined with no PoE1 store. */
  readonly shopWatchFor?: (game: Game) => ShopWatchPeer | undefined;
  /** The sold rule of a game: poe2 = `salesWatch`, poe1 the PoE1 job's, undefined with no PoE1 store. */
  readonly salesWatchFor?: (game: Game) => SalesWatchPeer | undefined;
  /** What the scanner saw vanish: poe1 only, undefined for poe2, which has no scanner. Absent = no PoE1 store. */
  readonly scannerFor?: (game: Game) => Pick<ScannerStore, 'vanishes'> | undefined;
  /** The liquidity module's functions. Absent = no liquidity module: the fixed drop order, /status.liquidity null. */
  readonly liquidity?: LiquidityPeer;
  /** The learned liquidity of a game: poe2 = `liquidity`, poe1 its own drain's, undefined with no PoE1 store. */
  readonly liquidityFor?: <G extends Game>(game: G) => LiquidityPeers[G] | undefined;
  /** The stored PoE1 dense pass, the ask's mark and its age. Absent = no ninja-poe1 module. */
  readonly ninjaPoe1?: NinjaPoe1Peer;
  /** The price module's own paid asks for the agent price door. Absent = no price module. */
  readonly agentPrice?: AgentPriceDeps['ask'];
  /** A POST /price is being answered now. Absent = no price module. */
  readonly pricing?: () => boolean;
  /** The status module's one Status, built per call; /v1/status reads it. */
  readonly statusNow?: () => Status;
  /** The agent member /status sends while the agent module runs. Absent = no agent module. */
  readonly agentStatus?: () => StatusAgent;
  /** The character doors' allowance. Absent = no character peer: /v1/status reads 0 and 20. */
  readonly agentCharacters?: { readonly callsThisHour: () => number; readonly cap: 20 };
  /** The agent doors with their routes' checks, replay, counters, deadline and archive line. Absent = no agent module. */
  readonly agentDoors?: {
    readonly search: AgentDoorCall<typeof runAgentSearch>;
    readonly price: AgentDoorCall<typeof runAgentPrice>;
    readonly rates: AgentDoorCall<typeof readAgentRates>;
    readonly ninja: AgentDoorCall<typeof readAgentNinja>;
    readonly itemFilters: AgentDoorCall<typeof readAgentItemFilters>;
    /** His characters, under the routes' one allowance. */
    readonly character: AgentDoorCall<typeof runAgentCharacter>;
    readonly characters: AgentDoorCall<typeof runAgentCharacters>;
    /** The build behind a link, its refusal as the route's body has it. */
    readonly buildSite: (
      request: AgentBuildSiteQuery,
      signal: AbortSignal,
    ) => Promise<BuildSiteOutcome>;
    /** The builds door over the stored ladder, a refusal with its status and body (a store error has no `AgentFailure`). */
    readonly ladder: (
      request: AgentBuildsQuery,
      signal: AbortSignal,
    ) => Promise<
      | { readonly ok: true; readonly answer: AgentBuildsAnswer }
      | { readonly ok: false; readonly answer: AgentAnswer }
    >;
  };
  /** A game's `Store.builds`, undefined with no store of that game. Absent = no builds module. */
  readonly buildsFor?: (game: Game) => BuildsStore | undefined;
  /** Both games' league watches, from memory. Absent = no settings module: /status leaves leagues out. */
  readonly leagues?: () => LeagueWatches;
  /** Wall ms a game's league list last changed, null with none. Absent = no settings module. */
  readonly leagueEpochMs?: (game: Game) => number | null;
  /** A game's held league list with dates, for plugins. Absent = no settings module. */
  readonly leagueList?: (game: Game) => PluginLeagues;
  /** The build last loaded from one of the user's characters, for plugins. Absent = no pob module. */
  readonly loadedBuild?: (game: Game) => LoadedBuild | null;
  /** The user's characters with the build last loaded of each, for the characters module. Absent = no pob module. */
  readonly loadedCharacters?: (game: Game) => readonly LoadedCharacter[];
  /** The pob module asks `characters` for the PoE2 character he plays. Absent = it is off. */
  readonly followsPlayed?: true;
  /** The store of met players a plugin keeps, asked by `load`. Provided by the pob module. */
  readonly players?: {
    /** The rule it refuses with, or null once added. */
    readonly add: (read: ReadPlayer) => string | null;
    readonly read: ReadPlayer;
  };
  /** The loaded characters and those the client log showed. Absent = no characters module. */
  readonly characters?: (game: Game) => readonly GameCharacter[];
  /**
   * poe.ninja's stored prices of uniques by name, for plugins; with a `base`, of the name's lines on it
   * when it has one, for the price module. A failed read throws. Absent = no ninja module.
   */
  readonly uniquePrices?: (game: Game, names: readonly string[], base?: string) => UniquePrices;
  /** PoE2 rates when poe.ninja has none, for the price module only. Absent = no rates-fallback module. */
  readonly ratesFallback?: RatesFallbackPeer;
};

/** The fallback's rates of a league at this instant (the digest hour, else the live exchange, else why not). */
type RatesFallbackPeer = {
  readonly ratesOf: (league: LeagueId) => FallbackRates;
  /**
   * A paid run's miss reads the live exchange now at the run's priority (`click`, an agent run's `agent`), one
   * shared read per league, and settles when it ends or the run's signal aborts; never rejects.
   */
  readonly ratesNow: (ask: RatesAsk, signal: AbortSignal) => Promise<void>;
};

/** The asking paid run as the price module holds it: its league, its game, and an agent run's priority. */
export type RatesAsk = {
  readonly league: LeagueId;
  readonly input: { readonly game: Game };
  /** An agent run; absent = the overlay's run at `click`. */
  readonly agent?: { readonly priority: 'agent' } | undefined;
};

/** The stored PoE1 pass a price and the dense route read: the body as downloaded, its row's stamp, its split. */
export type StoredDense = {
  readonly id: number;
  readonly league: LeagueId;
  /** The dense body byte for byte (UTF-8 text). */
  readonly body: string;
  /** Wall ms of the download (the row's `ts`). */
  readonly ts: number;
  readonly pass: Poe1Pass;
};

/** What a PoE1 price and /status read of the ninja-poe1 module, from memory. */
type NinjaPoe1Peer = {
  /** The newest stored pass, a status read: it never marks the pass wanted. */
  readonly latest: (league: LeagueId) => StoredDense | null;
  /** The stored bodies of the `n` passes before the newest, newest first; the agent index's spike guard reads them. */
  readonly priors: (league: LeagueId, n: number) => readonly string[];
  /**
   * The newest stored pass read by a PoE1 ask: none, or one older than the window, marks it wanted, and the next
   * due tick downloads with PoE1 closed. Every ask path reads through it.
   */
  readonly asked: (league: LeagueId) => StoredDense | null;
  /** Wall ms since the configured league's stored pass, null with none. */
  readonly passAgeMs: () => number | null;
};

/** The view a run reads, the drain's trigger and its status part. */
type LiquidityPeer = {
  readonly view: (
    league: string,
    category: string | null,
  ) => { readonly view: LiquidityView } | { readonly unreadable: string };
  readonly learnSoon: () => void;
  readonly status: () => Status['liquidity'];
};

/** The PoE1 drain's functions, its status with the last read error in it. */
type LiquidityPoe1Peer = Omit<LiquidityPeer, 'status'> & {
  readonly status: () => NonNullable<Status['liquidity']> & { readonly error: string | null };
};

/** Each game's liquidity functions. */
export type LiquidityPeers = { readonly poe2: LiquidityPeer; readonly poe1: LiquidityPoe1Peer };

/** A state file's parts a module may use, one per game through `storeFor`. */
type ModuleStore = {
  readonly meta: Pick<Meta, 'get' | 'put' | 'putDurable'>;
  /** The store's archive: the trade client appends one record per sent request and reads its writable check, the ninja module one record per poe.ninja answer. */
  readonly archive: Pick<Archive, 'append' | 'appendAnswer' | 'writable' | 'read'> &
    /** The agent doors' line append. Optional in the type only, as `scanner`: the root always sets it. */
    Partial<Pick<Archive, 'appendLine'>>;
  /** The stored poe.ninja passes. */
  readonly ninja: NinjaStore;
  /** The asks the price module records and its cached answer. */
  readonly pricing: Pick<
    Pricing,
    'recordAsk' | 'cachedAnswer' | 'checksByIds' | 'recordMarketWatchRun'
  >;
  /** The store's in-memory health. */
  readonly health: Store['health'];
  /** The `job_runs` and `job_state` queries, the jobs module's. */
  readonly jobs: JobsStore;
  /** my_listings, my_listing_asks and shop_polls, the shop-watch module's. */
  readonly shopWatch: ShopWatchStore;
  /** market_watch_deferrals, market_watch_runs and market_vanishes, the market-watch module's. */
  readonly marketWatch: MarketWatchStore;
  /** merchant_sales and sold_stamps, the sales-watch module's. */
  readonly salesWatch: SalesWatchStore;
  /** scan_runs and scan_vanishes, the scanner module's. Optional in the type only, as `storeFor`. */
  readonly scanner?: ScannerStore | undefined;
  /** stash_tabs, stash_snapshots and their items, the stash module's. Optional in the type only, as `scanner`. */
  readonly stash?: StashStore | undefined;
  /** agent_searches and agent_characters, the agent module's. Optional in the type only, as `scanner`. */
  readonly agent?: AgentStore | undefined;
  /** The three build tables, the builds module's. Optional in the type only, as `scanner`. */
  readonly builds?: BuildsStore | undefined;
  /** The liquidity tables' reads and ops, the liquidity module's. */
  readonly liquidity: Store['liquidity'];
  /** The registered heavy reads (the liquidity module's drain reads `liquidity.unconsumed`). */
  readonly reads: Store['reads'];
};

/** Why `storeFor` has no store: the game's file did not open at start. */
type StoreUnavailable = { readonly code: 'store.unavailable'; readonly game: Game };

type ModuleContext<S> = {
  readonly name: string;
  /** The daemon's server: the guards already run before every route added here. */
  readonly routes: FastifyInstance;
  readonly logger: FastifyBaseLogger;
  readonly clock: Clock;
  /** The daemon's data folder (`start/data-dir.ts`). */
  readonly dataDir: string;
  /** Whether one of these programs runs; absent = the machine's own process list. */
  readonly processRunning?: (imageNames: readonly string[]) => Promise<boolean>;
  /** The folder of the running entry, where a job's bare exe name resolves. */
  readonly binDir: string;
  /** The store's meta store, the reads and writes a module may make: the close steps stay the root's. */
  readonly store: ModuleStore;
  readonly trade: TradeContext;
  /** The one GameData built at start, or the init error when EE2's core or its data did not load. */
  readonly gameData: Result<GameData, string>;
  /**
   * The GameData of a game: poe2 = `gameData`, poe1 the APT core's, or its init error. Optional in the type only,
   * as `storeFor`: the composition root always sets it, a reader treats an absent member as PoE2 only.
   */
  readonly gameDataOf?: (game: Game) => Result<GameData, string>;
  /** The configured PoE2 league (the trade section's poe2League), null when none is set. */
  readonly poe2League: () => LeagueId | null;
  /**
   * The store of a game: poe2 = `store` always, poe1 when its open succeeded at start. Optional in the type
   * only: the composition root always sets it, a reader treats an absent member as PoE2 only.
   */
  readonly storeFor?: (game: Game) => Result<ModuleStore, StoreUnavailable>;
  /** The game's configured league, null when none is set. Optional in the type only, as `storeFor`. */
  readonly leagueOf?: (game: Game) => LeagueId | null;
  /** The trade section's ownAccounts, empty when none is listed. */
  readonly ownAccounts: () => readonly string[];
  readonly settings: S;
  /** Marks this module `failed` after register returned. Its routes stay. */
  readonly status: {
    readonly fail: (error: Error) => void;
    /** Marks this module `off`: its config turns it off, which is no failure. */
    readonly off: (reason: string) => void;
  };
  readonly daemon: {
    readonly view: () => DaemonView;
    /** Starts the stop path once; a second call changes nothing. */
    readonly stop: (reason: StopReason) => void;
  };
  readonly peers: Peers;
  /** This module's jobs over the run's one registry, never a peer. */
  readonly jobs: JobsContext;
  /** This module's Hub screens, registered inside register; the list closes after the loop. */
  readonly hub: HubContext;
  /** Facts and telemetry on the Hub bus, kinds prefixed by this module's name. */
  readonly bus: BusContext;
  /** The Hub build listing the root read before createServer, or its refusal. */
  readonly hubBuild: Result<HubBuild, string>;
  /** The daemon token and the root bus, for the hub module's documents and socket only; null on every other module's context. */
  readonly hubHost: HubHost | null;
  /** settings.json as published and each section's schema; `update` only on the settings module's context. */
  readonly settingsFile: SettingsFileReader | SettingsFile;
};

/** The published settings document and each section's schema, daemon first, then the modules in registry order. */
export type SettingsFileReader = {
  readonly read: () => SettingsDoc;
  readonly schemas: ReadonlyMap<string, z.ZodType>;
};

/** The reader and the store's one writer, handed only to the module named `settings`. */
export type SettingsFile = SettingsFileReader & {
  readonly update: (section: string, next: unknown) => Promise<Result<SettingsDoc, SettingsError>>;
};

/** What only the hub module reads: the token it writes into its documents and checks on the bus, the bus it fans out. */
export type HubHost = { readonly token: string; readonly bus: Pick<Bus, 'attach' | 'seq'> };

/** What register gives back: a stop the daemon calls in reverse registry order, and its peer functions. */
type ModuleStarted = {
  readonly stop?: () => Promise<void>;
  readonly provides?: Partial<Peers>;
  /** The one job registry, accepted only from the module named `jobs`. */
  readonly jobs?: JobRegistry;
};

export type ModuleDefinition<S> = {
  readonly name: string;
  /** Modules that must be registered before this one (earlier in modules.ts). */
  readonly dependsOn: readonly string[];
  /** Parses `{}` (TS-MOD-19). The settings step leaves unknown keys out and logs them, so a strict schema never refuses a newer file. */
  readonly settings: z.ZodType<S>;
  /** A throwing register of an optional module marks it failed; of a required one, fails the start. */
  readonly optional: boolean;
  readonly register: (ctx: ModuleContext<S>) => Promise<ModuleStarted>;
};

/** The context without the settings: the root adds them after its own parse. */
export type BaseContext = Omit<ModuleContext<unknown>, 'settings'>;

/** A defined module with its settings type closed over, so modules.ts can list modules of any settings. */
export type DaemonModule = {
  readonly name: string;
  readonly dependsOn: readonly string[];
  readonly optional: boolean;
  /** The module's settings schema, for the settings step and the TS-MOD-19 fitness test. */
  readonly settings: z.ZodType;
  readonly start: (ctx: BaseContext, rawSettings: unknown) => Promise<ModuleStarted>;
};

export const defineModule = <S>(definition: ModuleDefinition<S>): DaemonModule => ({
  name: definition.name,
  dependsOn: definition.dependsOn,
  optional: definition.optional,
  settings: definition.settings,
  // The root parsed these settings in its settings step: a failure here is a bug, so parse throws.
  start: async (ctx, rawSettings) =>
    definition.register({ ...ctx, settings: definition.settings.parse(rawSettings) }),
});
