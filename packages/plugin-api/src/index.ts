// @exile-workbench/plugin-api (ADR-0013): every type a plugin sees, and no runtime: its definition, the context its register gets, its own store and its manifest.
import type { FastifyBaseLogger, RouteOptions } from 'fastify';
import type { z } from 'zod';
import type {
  AgentBuildSiteAnswer,
  AgentBuildSiteRefusal,
  BusFrame,
  Game,
  JsonObject,
} from '@exile-workbench/contracts';
import type {
  GameCharacter,
  LoadedBuild,
  MetPlayer,
  PlayerAsk,
} from '@exile-workbench/contracts/pob';
import type { Archive, Meta, PluginStore } from '@exile-workbench/store';
import type { Grant, LocalModuleHost, LocalModuleParts, WindowSpec } from '@exile-workbench/trade';
import type { JobSpec, JobStateApi, M2Job } from '@exile-workbench/workers';

/** @public A plugin's `plugin.json`. */
export type { PluginManifest } from '@exile-workbench/contracts/plugins';
/**
 * @public What a view in a slot of a built-in Hub screen is mounted with: its page's default export is
 * `mount(element, hubApi, view)` and may answer a function, or a promise of one, called once when the view is left.
 */
export type { PluginSlot, PluginView } from '@exile-workbench/contracts/plugins';
/** @public A plugin's own store. */
export type { PluginStore } from '@exile-workbench/store';
/** @public A value a plugin binds into its SQL: the store's own parameter type. */
export type PluginSqlValue = Parameters<PluginStore['get']>[1][number];

/** The plugin's host: its `dataDir` is `<dataDir>\plugin-data\<name>\`. */
export type PluginHost = LocalModuleHost;

/** What `transports` answers. */
export type PluginTransports = LocalModuleParts;

/** @public Routes under `/v1/plugins/<name>/` or `/hub/data/plugin-<name>/`, each with zod schemas for its input and every answer. */
export type PluginRoutes = { readonly route: (options: RouteOptions) => void };

/** The public store writes a plugin may make, counted and logged with its name. */
export type PluginPublicStore = {
  readonly meta: Pick<Meta, 'get' | 'put'>;
  readonly archive: Pick<Archive, 'append'>;
};

/**
 * A plugin's jobs, under its own name. `define` does NOT start the job: call the answered job's `start()`, and
 * its `stop()` in the stop the register answers. A job still not started when the register window closes is logged as
 * `plugin.job-not-started`.
 */
export type PluginJobs = {
  /** Defines a job and answers it, not started. */
  readonly define: (spec: JobSpec) => M2Job;
  readonly state: JobStateApi;
};

/** @public The Hub bus, kinds prefixed `plugin.<name>.`. */
export type PluginBus = {
  readonly publish: (kind: string, data: JsonObject) => void;
  readonly telemetry: (kind: string, data: JsonObject) => void;
  readonly subscribe: (onFrame: (frame: BusFrame) => void) => () => void;
};

/** @public The bank's answer to an acquire: granted, refused with a wait, or stopped (no bank, or it stops). */
export type PluginGrant = Grant;

/**
 * @public The identity to acquire on, `own` by default or one the plugin's `transports` handed. A plugin
 * always asks at `background`: any other priority or member is refused.
 */
export type PluginAcquireOptions = {
  readonly identity?: string;
};

/** @public One answer the plugin got after a grant, named by the same family and identity as its acquire. */
export type PluginObserved = PluginAcquireOptions & {
  readonly family: string;
  /** The HTTP status, null when no answer came. */
  readonly status: number | null;
  readonly headers: Readonly<Record<string, string>>;
};

/**
 * @public The plugin's own bank families `plugin.<plugin>.<name>`, paced by their windows. `family` is
 * declared during register only; the others take the declared short `name` and refuse any other family or identity. They are optional members of API 1.
 */
export type PluginTrade = {
  readonly family: (declaration: { readonly name: string; readonly window: WindowSpec }) => void;
  readonly acquire?: (
    family: string,
    signal: AbortSignal,
    options?: PluginAcquireOptions,
  ) => Promise<PluginGrant>;
  readonly observe?: (answer: PluginObserved) => void;
  /**
   * A person restored access to what answered 401 or 403 (signed in, passed a check): the family may send again. Only
   * after an act of a person, never on a timer or at start. The pace, a 429's wait and a pause stay.
   */
  readonly accessRestored?: (family: string, options?: PluginAcquireOptions) => void;
};

/** @public One league of the held list; dates are GGG's ISO 8601 UTC strings, null when the source has none (PoE2). */
export type PluginLeague = {
  readonly name: string;
  readonly startAt: string | null;
  readonly endAt: string | null;
};

/** @public A game's held league list as the settings module holds it; never a read of the site. */
export type PluginLeagues = {
  /** The configured league, '' with none. */
  readonly configured: string;
  /** Whether `configured` is in the held list; null while no list is held or no league is configured. */
  readonly listed: boolean | null;
  /** Wall ms of the held list's read, null with none. */
  readonly readAtMs: number | null;
  /** In GGG's order; null while no list is held. */
  readonly leagues: readonly PluginLeague[] | null;
};

/**
 * @public The build the user last loaded from their own character of a game: `class` (the ascendancy as PoB names it,
 * the class while unascended), `mainSkill` (PoB's name of the active skill, null when it is not known), `level`,
 * `league` (absent when GGG sent none) and `loadedAtMs`. No account and no character name.
 */
export type PluginBuild = LoadedBuild;

/**
 * @public One character of a game. `build` not null: the user loaded it in Path of Building, so it is
 * certainly his. `build` null: its name was only SEEN in the game's client log, which names party members in the same
 * lines as the user, so it can be somebody else's. A character they deleted stays in the list.
 */
export type PluginCharacter = GameCharacter;

/**
 * @public The build behind a link, `code` as the site sent it (an export code or the XML), or why there is none:
 * `message` for the reader as it is, `retryAfterS` with a site that asked to wait.
 */
export type PluginBuildSite = AgentBuildSiteAnswer | AgentBuildSiteRefusal;

/** @public poe.ninja's price of a unique by its name, the cheapest of its lines. */
export type PluginUniquePrice = {
  readonly divines: number;
  readonly chaos: number;
  readonly exalted: number;
  /** poe.ninja's count of listings on that line, null when it tells none. */
  readonly listings: number | null;
  /** Too few listings or trades to trust it. */
  readonly thin: boolean;
  /** How many lines the name has, one a base. Over 1 this is the lowest of several prices, never the item's own. */
  readonly bases: number;
  /** Its lines differ from copy to copy and this is one price for them all: a copy can cost less or far more. Absent = they do not, or it is not known. */
  readonly linesVary?: true;
};

/**
 * @public The newest stored poe.ninja pass of the configured league, or why there is none: `off` (a game with no such
 * prices, or no part of the daemon that keeps them), `no-league`, `no-pass`, `unreadable`.
 */
export type PluginUniquePrices =
  | {
      readonly state: 'ready';
      readonly league: string;
      /** Wall ms the pass was downloaded. */
      readonly downloadedAtMs: number;
      /** By every name asked; null for a name poe.ninja has no line of. */
      readonly prices: Readonly<Record<string, PluginUniquePrice | null>>;
    }
  | {
      readonly state: 'off' | 'no-league' | 'no-pass' | 'unreadable';
      /** The configured league, null when it is not known. */
      readonly league: string | null;
    };

/** @public A command `<plugin>.<name>` in the list (MCP and `ew-pob`); `input` is zod 4, a throw answers the fault. */
export type PluginCommand<I> = {
  readonly name: string;
  readonly purpose?: string;
  readonly input: z.ZodType<I>;
  readonly run: (
    input: I,
    signal: AbortSignal,
  ) => Promise<{ readonly text: string; readonly data: unknown }>;
};

/** @public A player of the ladder as `load` asks for him: the account in any of its spellings. */
export type PluginPlayerAsk = PlayerAsk;

/** @public What the plugin's store has of him: a build's code with its date, that he was met without one, or nobody. */
export type PluginPlayer = MetPlayer;

/** @public Registered during register only. */
export type PluginAgent = {
  readonly command: <I>(command: PluginCommand<I>) => void;
  /** The plugin's store of met players for `load` with `ladder`. One plugin has it. A throw is logged and answered as a store that was not read. Optional in API 1. */
  readonly player?: (read: (ask: PluginPlayerAsk) => PluginPlayer) => void;
};

/**
 * API 1: what a plugin's register gets. Every member refuses with `plugin context closed` once the register
 * window closed, but `pluginStore`, `jobs`, `bus`, `status`, `logger`, `build`, `characters`, `buildSite` and `uniquePrices`, which run inside the plugin's own
 * wrappers after it. A later member of API 1 is optional in this type and read by presence.
 */
export type PluginContext<S> = {
  readonly name: string;
  readonly settings: S;
  readonly routes: PluginRoutes;
  readonly logger: FastifyBaseLogger;
  readonly clock: {
    readonly nowMs: () => number;
    readonly monoMs: () => number;
    readonly sleep: (ms: number, signal?: AbortSignal) => Promise<void>;
  };
  readonly status: {
    readonly fail: (error: Error) => void;
    readonly off: (reason: string) => void;
  };
  readonly jobs: PluginJobs;
  readonly bus: PluginBus;
  readonly trade: PluginTrade;
  readonly agent: PluginAgent;
  readonly store: PluginPublicStore;
  readonly pluginStore: PluginStore;
  readonly host: PluginHost;
  /** A game's held league list, null when no settings module runs. Optional in API 1. */
  readonly leagues?: (game: Game) => PluginLeagues | null;
  /**
   * The loaded build of a game, kept over a restart; null when none was loaded. It never throws: switched off, it
   * answers null. Callable after the register window, as `pluginStore` is. Optional in API 1.
   */
  readonly build?: (game: Game) => PluginBuild | null;
  /**
   * The characters of a game, the last seen first, one a name; empty with none. It never throws: switched off, it
   * answers an empty list. Callable after the register window, as `build` is. Optional in API 1.
   */
  readonly characters?: (game: Game) => readonly PluginCharacter[];
  /**
   * Asks a build site for the build of a link, in the daemon's one line of that site with its limits: it can take up
   * to 60 s, and at most two links of a plugin wait: a third gets `site-wait`. It never rejects. Callable after the register window. Optional in API 1.
   */
  readonly buildSite?: (link: string) => Promise<PluginBuildSite>;
  /**
   * poe.ninja's prices of uniques by name, from what the daemon stored: it sends nothing and starts no download. Each
   * call reads the newest pass. It never throws. Callable after the register window. Optional in API 1.
   */
  readonly uniquePrices?: (game: Game, names: readonly string[]) => PluginUniquePrices;
};

/** @public What register answers: its stop. `provides` and `jobs` are refused. */
export type PluginStarted = { readonly stop?: () => Promise<void> };

/**
 * A plugin entry's default export. `optional` is always true and never declared. A plugin bundles its own zod,
 * which MUST be zod 4: the daemon checks `settings` by shape (a `_zod` member and `safeParse`).
 */
export type PluginDefinition<S> = {
  readonly name: string;
  /** Built-in modules only, none by default: a plugin never depends on another plugin in API 1. */
  readonly dependsOn?: readonly string[];
  /** Parses `{}` (TS-MOD-19); an empty strict object by default. */
  readonly settings?: z.ZodType<S>;
  readonly register?: (ctx: PluginContext<S>) => Promise<PluginStarted>;
  /** Run before the bank registers, against the 2000 ms bound. */
  readonly transports?: (host: PluginHost) => Promise<PluginTransports>;
};
