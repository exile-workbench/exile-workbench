// defineModule (ADR-0003, S7 R7): the one shape of a daemon module, the context the composition root hands its register, and what a module gives back.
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
import type { GameCharacter, LoadedBuild, LoadedCharacter } from '@exile-workbench/contracts/pob';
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

/** S43 R18: a link's transport, by the link's host and where a redirect of it may lead. */
export type BuildSiteTransportOf = (
  host: BuildSiteTransportOptions['host'],
  follow: BuildSiteTransportOptions['follow'],
) => TradeTransport;

/** The trade part of the context: every transport the root built. */
export type TradeContext = {
  readonly transports: readonly TradeTransport[];
  /** S3 R27: the session file store over the data folder, null when DPAPI did not load. */
  readonly session: SessionStore | null;
  /** S3 R3: why no own transport was built (a bad or missing contact, no DPAPI), null when it was. */
  readonly ownError: string | null;
  /** S8 R3: the poe.ninja transport, never in `transports`. Null = none built (no contact, spec Q12). */
  readonly ninja: TradeTransport | null;
  /** S37 R2: the transport to GGG's CDN (the exchange digest). Optional in the type only: absent = none built. */
  readonly cdn?: TradeTransport | null;
  /** S35 R3: one PoE2 character call's OAuth transport, home's identity. Null or absent = no own transport. */
  readonly oauth?: ((call: OAuthCall) => TradeTransport) | null;
  /** S43 R18, R22: the transport to one host of the build-site table, for one link. Null or absent = none built (no contact). */
  readonly buildSite?: BuildSiteTransportOf | null;
  /** S48 R23: the bank's families, the plugin ones declared at start. Optional in the type only: the root always sets it. */
  readonly families?: FamilyTable;
  /** S27: the local modules. Optional in the type only: the root always sets it, a reader treats an absent one as no module. */
  readonly local?: {
    readonly rows: () => readonly BankIdentitiesAnswer['modules'][number][];
    readonly moduleOf: (id: string) => string | null;
    /** R15, R18: the ready modules' choosers combined, null with none. */
    readonly chooser: TransportChooser | null;
  };
};

/** The ninja module's functions (S8 Task 18): its view, the S4 reads over it and the pass age /status shows. */
type NinjaPeer = {
  readonly view: (league: LeagueId | null) => NinjaView;
  readonly rateTableOf: typeof rateTableOf;
  readonly priceExchange: typeof priceExchange;
  readonly toAgentRates: typeof toAgentRates;
  /** S8 R33: the monotonic interest time since the newest stored pass, null when not of interest. */
  readonly passAgeMs: () => number | null;
  /** S17 R28: the served row's age when it read a unique type, null otherwise; from memory, no interest mark. */
  readonly uniquesAgeMs: () => number | null;
};

/** The trade module's status part (S3 R25): S1's session boolean and the archive flag. The off reason is the module row's error. */
export type TradeStatusPart = {
  readonly session: boolean;
  readonly archiveDegraded: boolean;
  /** PROPOSED 11.12.2026: set only when a cookie is stored and a game's client saw it refused on its last use. */
  readonly sessionRefused?: true;
};

/** The game presence as /status shows it (S1 R19 `game`). */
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
  /** S25 R6, R11: the PoE1 store's health, null when its open failed. Optional in the type: the root always sets it. */
  readonly storePoe1?: Status['store'];
  /** S48 R11: the plugins' counts. Optional in the type: the root always sets it. */
  readonly plugins?: Status['plugins'];
  readonly modules: readonly ModuleRow[];
};

/** Why the daemon stops: POST /shutdown, a signal (S7 R8) or POST /restart (the Hub's restart). */
export type StopReason = 'shutdown' | 'signal' | 'restart';

/** S6 R49: a unique's stored price asked with a base: `offBase` = it has no line of that base, so the price is another's. */
export type UniquePrice = PluginUniquePrice & { readonly offBase?: true };
type ReadyUniquePrices = Extract<PluginUniquePrices, { readonly state: 'ready' }>;
/** S48 R45: what a plugin gets, each price with the mark of S6 R49. */
export type UniquePrices =
  | Exclude<PluginUniquePrices, ReadyUniquePrices>
  | (Omit<ReadyUniquePrices, 'prices'> & {
      readonly prices: Readonly<Record<string, UniquePrice | null>>;
    });

/** S42 R2: a door's entry without its deps: the request and the caller's signal to the outcome before HTTP. */
type AgentDoorCall<Run extends (deps: never, request: never, signal: AbortSignal) => unknown> = (
  request: Parameters<Run>[1],
  signal: AbortSignal,
) => ReturnType<Run>;

/** The narrow functions one module offers another; the composition root adapts them (modules.md). */
export type Peers = {
  /** S48 R24: S40's command list, plugins add theirs at start. Provided by the pob module. */
  readonly agentCommands?: CommandRegistry;
  readonly game: () => GameView;
  /** Counts one GGG answer that failed its schema in the status module's ledger (S1 R26). */
  readonly recordViolation: (
    schema: GggSchemaName,
    violation: ContractViolation,
    family: Family,
  ) => void;
  /** The bank module's status, null while no bank runs (S2 R30). */
  readonly bankStatus: () => BankStatus | null;
  /** The bank's acquire. Absent = no bank registered: a consumer answers `{ kind: 'stopped' }`. */
  readonly bankAcquire?: Bank['acquire'];
  /** The bank's observe (S2 R20). Absent = no bank registered. */
  readonly bankObserve?: Bank['observe'];
  /** S27 R11: the bank's estimate and an identity's status. Absent = no bank registered. */
  readonly bankEstimate?: Bank['estimate'];
  readonly bankStatusOf?: Bank['statusOf'];
  /** S2 R34: keeps the default identity's reserved background search for these origins. Absent = no bank registered. */
  readonly bankKeepSearch?: (origins: readonly string[]) => void;
  /** S2 R35: an identity's stored session changed, the families GGG refused on it may send again. Absent = no bank registered. */
  readonly bankCredentialChanged?: (identity: string) => void;
  /** S48 R44: a person restored access to one refused family of one origin. Absent = no bank registered. */
  readonly bankAccessRestored?: CheckedBank['accessRestored'];
  /** The trade module's status part. Absent = no trade module: /status.session reads false. */
  readonly tradeStatus?: () => TradeStatusPart;
  /** The trade2 client facade (S3), for S4 and R26's served-from-memory test. */
  readonly trade2?: Trade2Client;
  /**
   * S22 R9: the client of a game over the one bank, guard, session and own transport: poe2 = `trade2`, poe1 only while
   * `storeFor('poe1')` is Ok. Absent = no trade module (or it is off).
   */
  readonly tradeFor?: <G extends Game>(game: G) => TradeClientOf<G> | undefined;
  /** GGG's last `x-rate-limit-*` headers per family on the own identity (the trade-proxy hands them to EE2). */
  readonly tradeRateHeaders?: (family: Family) => Readonly<Record<string, string>>;
  /** The ninja module's functions (S8). Absent = no ninja module: /status.ninja reads null. */
  readonly ninja?: NinjaPeer;
  /** The background jobs' rows (S8). Absent = no job runs: /status.workers reads empty. */
  readonly workers?: () => readonly WorkerStatus[];
  /** S12a R26, R27: the user's PoE2 shop. Absent = no shop-watch module. */
  readonly shopWatch?: ShopWatchPeer;
  /** S12c R15: the one sold rule over the sales ledger. Absent = no sales-watch module. */
  readonly salesWatch?: SalesWatchPeer;
  /** S28 R10: the shop of a game: poe2 = `shopWatch`, poe1 the PoE1 job's, undefined with no PoE1 store. */
  readonly shopWatchFor?: (game: Game) => ShopWatchPeer | undefined;
  /** S28 R10: the sold rule of a game: poe2 = `salesWatch`, poe1 the PoE1 job's, undefined with no PoE1 store. */
  readonly salesWatchFor?: (game: Game) => SalesWatchPeer | undefined;
  /** S29 R5: what the scanner saw vanish: poe1 only, undefined for poe2, which has no scanner. Absent = no PoE1 store. */
  readonly scannerFor?: (game: Game) => Pick<ScannerStore, 'vanishes'> | undefined;
  /** The liquidity module's functions (S13). Absent = no liquidity module: the M1 drop key, /status.liquidity null. */
  readonly liquidity?: LiquidityPeer;
  /** S30 R2: the learned liquidity of a game: poe2 = `liquidity`, poe1 its own drain's, undefined with no PoE1 store. */
  readonly liquidityFor?: <G extends Game>(game: G) => LiquidityPeers[G] | undefined;
  /** S23 R25, R26: the stored PoE1 dense pass, the ask's mark and its age. Absent = no ninja-poe1 module. */
  readonly ninjaPoe1?: NinjaPoe1Peer;
  /** S34 R19: the price module's own paid asks for the agent price door. Absent = no price module. */
  readonly agentPrice?: AgentPriceDeps['ask'];
  /** S40 R30: a POST /price is being answered now. Absent = no price module. */
  readonly pricing?: () => boolean;
  /** S34 R10, D-S34-7: the status module's one Status, built per call; /v1/status reads it. */
  readonly statusNow?: () => Status;
  /** S34 R10: the agent member /status sends while the agent module runs. Absent = no agent module. */
  readonly agentStatus?: () => StatusAgent;
  /** S35 R7: the character doors' allowance. Absent = no character peer: /v1/status reads 0 and 20. */
  readonly agentCharacters?: { readonly callsThisHour: () => number; readonly cap: 20 };
  /** S42 R2: the agent doors with their routes' checks, replay, counters, deadline and archive line. Absent = no agent module. */
  readonly agentDoors?: {
    readonly search: AgentDoorCall<typeof runAgentSearch>;
    readonly price: AgentDoorCall<typeof runAgentPrice>;
    readonly rates: AgentDoorCall<typeof readAgentRates>;
    readonly ninja: AgentDoorCall<typeof readAgentNinja>;
    readonly itemFilters: AgentDoorCall<typeof readAgentItemFilters>;
    /** S43 R2: his characters, under the routes' one allowance. */
    readonly character: AgentDoorCall<typeof runAgentCharacter>;
    readonly characters: AgentDoorCall<typeof runAgentCharacters>;
    /** S43 R15: the build behind a link, its refusal as the route's body has it. */
    readonly buildSite: (
      request: AgentBuildSiteQuery,
      signal: AbortSignal,
    ) => Promise<BuildSiteOutcome>;
    /** S43 R2, R23: the builds door over the stored ladder, a refusal with its status and body (a store error has no `AgentFailure`). */
    readonly ladder: (
      request: AgentBuildsQuery,
      signal: AbortSignal,
    ) => Promise<
      | { readonly ok: true; readonly answer: AgentBuildsAnswer }
      | { readonly ok: false; readonly answer: AgentAnswer }
    >;
  };
  /** S35 R11: a game's `Store.builds`, undefined with no store of that game. Absent = no builds module. */
  readonly buildsFor?: (game: Game) => BuildsStore | undefined;
  /** S16 R37: both games' league watches, from memory. Absent = no settings module: /status leaves leagues out. */
  readonly leagues?: () => LeagueWatches;
  /** S16 A16: wall ms a game's league list last changed, null with none. Absent = no settings module. */
  readonly leagueEpochMs?: (game: Game) => number | null;
  /** S48 R27: a game's held league list with dates, for plugins. Absent = no settings module. */
  readonly leagueList?: (game: Game) => PluginLeagues;
  /** S48 R29: the build last loaded from one of the user's characters, for plugins. Absent = no pob module. */
  readonly loadedBuild?: (game: Game) => LoadedBuild | null;
  /** S48 R36: the user's characters with the build last loaded of each, for the characters module. Absent = no pob module. */
  readonly loadedCharacters?: (game: Game) => readonly LoadedCharacter[];
  /** S40 R31: the pob module asks `characters` for the PoE2 character he plays. Absent = it is off. */
  readonly followsPlayed?: true;
  /** S48 R35: the loaded characters and those the client log showed. Absent = no characters module. */
  readonly characters?: (game: Game) => readonly GameCharacter[];
  /**
   * S48 R45: poe.ninja's stored prices of uniques by name, for plugins; S6 R49: with a `base`, of the name's lines on it
   * when it has one, for the price module. A failed read throws. Absent = no ninja module.
   */
  readonly uniquePrices?: (game: Game, names: readonly string[], base?: string) => UniquePrices;
  /** S37: PoE2 rates when poe.ninja has none, for the price module only (R12). Absent = no rates-fallback module. */
  readonly ratesFallback?: RatesFallbackPeer;
};

/** S37 R1: the fallback's rates of a league at this instant (the digest hour, else the live exchange, else why not). */
type RatesFallbackPeer = {
  readonly ratesOf: (league: LeagueId) => FallbackRates;
  /**
   * S37 R7a: a paid run's miss reads the live exchange now at the run's priority (`click`, an agent run's `agent`), one
   * shared read per league, and settles when it ends or the run's signal aborts; never rejects.
   */
  readonly ratesNow: (ask: RatesAsk, signal: AbortSignal) => Promise<void>;
};

/** S37 R7a: the asking paid run as the price module holds it: its league, its game, and an agent run's priority. */
export type RatesAsk = {
  readonly league: LeagueId;
  readonly input: { readonly game: Game };
  /** S34 R19: an agent run; absent = the overlay's run at `click`. */
  readonly agent?: { readonly priority: 'agent' } | undefined;
};

/** S23 R26: the stored PoE1 pass a price and the dense route read: the body as downloaded, its row's stamp, its split. */
export type StoredDense = {
  readonly id: number;
  readonly league: LeagueId;
  /** The dense body byte for byte (UTF-8 text). */
  readonly body: string;
  /** Wall ms of the download (the row's `ts`). */
  readonly ts: number;
  readonly pass: Poe1Pass;
};

/** S23: what a PoE1 price and /status read of the ninja-poe1 module, from memory. */
type NinjaPoe1Peer = {
  /** The newest stored pass, a status read: it never marks the pass wanted. */
  readonly latest: (league: LeagueId) => StoredDense | null;
  /** S34 R23: the stored bodies of the `n` passes before the newest, newest first; the agent index's spike guard reads them. */
  readonly priors: (league: LeagueId, n: number) => readonly string[];
  /**
   * R25: the newest stored pass read by a PoE1 ask: none, or one older than R25's window, marks it wanted, and the next
   * due tick downloads with PoE1 closed. Every ask path reads through it.
   */
  readonly asked: (league: LeagueId) => StoredDense | null;
  /** Wall ms since the configured league's stored pass, null with none. */
  readonly passAgeMs: () => number | null;
};

/** S13: the view a run reads (R21), the drain's trigger (R15) and its status part (R40). */
type LiquidityPeer = {
  readonly view: (
    league: string,
    category: string | null,
  ) => { readonly view: LiquidityView } | { readonly unreadable: string };
  readonly learnSoon: () => void;
  readonly status: () => Status['liquidity'];
};

/** S30 R1, D-S30P-4: the PoE1 drain's functions, its status with the last read error in it. */
type LiquidityPoe1Peer = Omit<LiquidityPeer, 'status'> & {
  readonly status: () => NonNullable<Status['liquidity']> & { readonly error: string | null };
};

/** S30 R2: each game's liquidity functions. */
export type LiquidityPeers = { readonly poe2: LiquidityPeer; readonly poe1: LiquidityPoe1Peer };

/** A state file's parts a module may use (S5), one per game through `storeFor` (S25 R7). */
type ModuleStore = {
  readonly meta: Pick<Meta, 'get' | 'put' | 'putDurable'>;
  /** S5's archive: S3 appends one record per sent request and reads its writable check, S8 one record per poe.ninja answer. */
  readonly archive: Pick<Archive, 'append' | 'appendAnswer' | 'writable' | 'read'> &
    /** S34 R8: the agent doors' line append. Optional in the type only, as `scanner`: the root always sets it. */
    Partial<Pick<Archive, 'appendLine'>>;
  /** S8 R10: the stored poe.ninja passes. */
  readonly ninja: NinjaStore;
  /** S5: the asks the price module records and its cached answer. */
  readonly pricing: Pick<
    Pricing,
    'recordAsk' | 'cachedAnswer' | 'checksByIds' | 'recordMarketWatchRun'
  >;
  /** S5 R21: the store's in-memory health (S6 R23's storeWritable). */
  readonly health: Store['health'];
  /** S10 R5: the `job_runs` and `job_state` queries, the jobs module's. */
  readonly jobs: JobsStore;
  /** S12a: my_listings, my_listing_asks and shop_polls, the shop-watch module's. */
  readonly shopWatch: ShopWatchStore;
  /** S12b: market_watch_deferrals, market_watch_runs and market_vanishes, the market-watch module's. */
  readonly marketWatch: MarketWatchStore;
  /** S12c: merchant_sales and sold_stamps, the sales-watch module's. */
  readonly salesWatch: SalesWatchStore;
  /** S29: scan_runs and scan_vanishes, the scanner module's. Optional in the type only (D-S29P-2), as `storeFor`. */
  readonly scanner?: ScannerStore | undefined;
  /** S29: stash_tabs, stash_snapshots and their items, the stash module's. Optional in the type only, as `scanner`. */
  readonly stash?: StashStore | undefined;
  /** S34, S35: agent_searches and agent_characters, the agent module's. Optional in the type only, as `scanner`. */
  readonly agent?: AgentStore | undefined;
  /** S35 R11: the three build tables, the builds module's. Optional in the type only, as `scanner`. */
  readonly builds?: BuildsStore | undefined;
  /** S13: the liquidity tables' reads and ops, the liquidity module's. */
  readonly liquidity: Store['liquidity'];
  /** S9 R17: the registered heavy reads (S13's drain reads `liquidity.unconsumed`). */
  readonly reads: Store['reads'];
};

/** S25 R7: why `storeFor` has no store: the game's file did not open at start. */
type StoreUnavailable = { readonly code: 'store.unavailable'; readonly game: Game };

type ModuleContext<S> = {
  readonly name: string;
  /** The daemon's server: the guards already run before every route added here. */
  readonly routes: FastifyInstance;
  readonly logger: FastifyBaseLogger;
  readonly clock: Clock;
  /** S10 R5: the daemon's data folder (`start/data-dir.ts`). */
  readonly dataDir: string;
  /** Whether one of these programs runs; absent = the machine's own process list. */
  readonly processRunning?: (imageNames: readonly string[]) => Promise<boolean>;
  /** S10 R5, D-S10P-7: the folder of the running entry, where a job's bare exe name resolves. */
  readonly binDir: string;
  /** S5's meta store, the reads and writes a module may make: the close steps stay the root's. */
  readonly store: ModuleStore;
  readonly trade: TradeContext;
  /** S6 R14: the one GameData built at start, or the init error when EE2's core or its data did not load. */
  readonly gameData: Result<GameData, string>;
  /**
   * S23 R7: the GameData of a game: poe2 = `gameData`, poe1 the APT core's, or its init error. Optional in the type only,
   * as `storeFor` (D-S25-4): the composition root always sets it, a reader treats an absent member as PoE2 only.
   */
  readonly gameDataOf?: (game: Game) => Result<GameData, string>;
  /** The configured PoE2 league (the trade section's poe2League), null when none is set. */
  readonly poe2League: () => LeagueId | null;
  /**
   * S25 R7: the store of a game: poe2 = `store` always, poe1 when its open succeeded at start. Optional in the type
   * only (D-S25-4): the composition root always sets it, a reader treats an absent member as PoE2 only.
   */
  readonly storeFor?: (game: Game) => Result<ModuleStore, StoreUnavailable>;
  /** S25 R8: the game's configured league, null when none is set. Optional in the type only, as `storeFor`. */
  readonly leagueOf?: (game: Game) => LeagueId | null;
  /** The trade section's ownAccounts (S4 R36), empty when none is listed. */
  readonly ownAccounts: () => readonly string[];
  readonly settings: S;
  /** Marks this module `failed` after register returned. Its routes stay (S7 R7). */
  readonly status: {
    readonly fail: (error: Error) => void;
    /** Marks this module `off`: its config turns it off, which is no failure (S3 failure matrix). */
    readonly off: (reason: string) => void;
  };
  readonly daemon: {
    readonly view: () => DaemonView;
    /** Starts the stop path once; a second call changes nothing (S7 R8). */
    readonly stop: (reason: StopReason) => void;
  };
  readonly peers: Peers;
  /** S10 R3: this module's jobs over the run's one registry, never a peer (D-S10P-6). */
  readonly jobs: JobsContext;
  /** S14 HS1: this module's Hub screens, registered inside register; the list closes after the loop. */
  readonly hub: HubContext;
  /** S14 HS4: facts and telemetry on the Hub bus, kinds prefixed by this module's name. */
  readonly bus: BusContext;
  /** S14 R2, D-S14P-3: the Hub build listing the root read before createServer, or its refusal. */
  readonly hubBuild: Result<HubBuild, string>;
  /** S14 D-S14-X3: the daemon token and the root bus, for the hub module's documents and socket only; null on every other module's context. */
  readonly hubHost: HubHost | null;
  /** S16 R2: settings.json as published and each section's schema; `update` only on the settings module's context. */
  readonly settingsFile: SettingsFileReader | SettingsFile;
};

/** S16 R2: the published settings document and each section's schema, daemon first, then the modules in registry order. */
export type SettingsFileReader = {
  readonly read: () => SettingsDoc;
  readonly schemas: ReadonlyMap<string, z.ZodType>;
};

/** S16 R2: the reader and S5's one writer, handed only to the module named `settings`. */
export type SettingsFile = SettingsFileReader & {
  readonly update: (section: string, next: unknown) => Promise<Result<SettingsDoc, SettingsError>>;
};

/** What only the hub module reads: the token it writes into its documents and checks on the bus, the bus it fans out. */
export type HubHost = { readonly token: string; readonly bus: Pick<Bus, 'attach' | 'seq'> };

/** What register gives back: a stop the daemon calls in reverse registry order, and its peer functions. */
type ModuleStarted = {
  readonly stop?: () => Promise<void>;
  readonly provides?: Partial<Peers>;
  /** S10 R2, D-S10P-6: the one job registry, accepted only from the module named `jobs`. */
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
