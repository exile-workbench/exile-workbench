// The plugins in the composition root (S48 D-S48-7, D-S48-8, R21): the enabled set from settings.json, and the plugin step between the modules' register and bind with its contexts and its stops on the close stack.
import { join } from 'node:path';
import type { FastifyBaseLogger, FastifyInstance } from 'fastify';
import {
  PluginsAnswerSchema,
  PluginsSettingsSchema,
  type PluginsSettings,
} from '@exile-workbench/contracts/plugins';
import { ApiErrorSchema } from '@exile-workbench/contracts';
import { openPluginStore, type SettingsDoc } from '@exile-workbench/store';
import type { CommandRegistry } from '@exile-workbench/pob';
import type { FamilyTable } from '@exile-workbench/trade';
import type { JobRegistry } from '@exile-workbench/workers';
import type { Clock } from './adapters/clock.ts';
import { createFsAdapter } from './adapters/fs.ts';
import type { Bus } from './bus.ts';
import type { BaseContext, Peers, SettingsFile } from './define-module.ts';
import { GUARD_REPLIES } from './http/guards.ts';
import { jobsContextOf } from './jobs-context.ts';
import type { RegistryRow } from './modules.ts';
import type { Closer } from './start/close-stack.ts';
import {
  issuePluginContext,
  type PluginBank,
  type PluginContextParts,
} from './start/plugin-context.ts';
import { registerPlugins, stopPlugins } from './start/plugin-register.ts';
import { registerPluginOverlayFiles } from './start/plugin-overlay-files.ts';
import { pluginRowOf, pluginStopBoundMs } from './start/plugin-rows.ts';
import { slotRowsOf, type PluginUrlOf } from './start/plugin-slots.ts';
import type { EnabledPlugins, LoadedPlugins, PluginEntry } from './start/plugins.ts';
import {
  afterCrash,
  crashNoteOf,
  crashReason,
  takeCrashNote,
  writeCrashNote,
} from './start/plugins-crash.ts';
import { retireLocalModulesList } from './start/plugins-migration.ts';

/** D-S48-7: the section as the settings module writes it; an unreadable one enables nothing. */
const pluginsSectionOf = (doc: SettingsDoc): PluginsSettings => {
  const section = PluginsSettingsSchema.safeParse(doc['plugins'] ?? {});
  return section.success ? section.data : { enabled: {}, safeStart: null, crashed: {} };
};

/** R21, D-S48-7: `--no-plugins`, a set `safeStart`, else the enabled names with their recorded versions. */
export const enabledPluginsOf = (
  doc: SettingsDoc,
  flags: { readonly noPlugins: boolean },
): EnabledPlugins => {
  const read = pluginsSectionOf(doc);
  const enabled = new Map(
    Object.entries(read.enabled).map(([name, { version }]) => [name, { version }]),
  );
  if (flags.noPlugins) {
    return { mode: 'no-plugins', enabled };
  }
  // R17: a plugin a crash note named stays off with its reason until its Enable clears the entry.
  const off = new Map(
    Object.entries(read.crashed).map(([name, { atUtc }]) => [name, crashReason(atUtc)]),
  );
  return { mode: read.safeStart === null ? 'normal' : 'safe-start', enabled, off };
};

type StartingDeps = {
  readonly dataDir: string;
  readonly settings: Pick<SettingsFile, 'read' | 'update'>;
  readonly noPlugins: boolean;
  readonly log: Pick<FastifyBaseLogger, 'info' | 'warn'>;
};

/** R15, R17: the local-modules list retired, the crash note applied to the section, then the enabled set. */
export const startingPlugins = async (deps: StartingDeps): Promise<EnabledPlugins> => {
  const fs = createFsAdapter();
  const log = {
    info: (fields: Readonly<Record<string, unknown>>, line: string) => {
      deps.log.info(fields, line);
    },
  };
  await retireLocalModulesList({ dataDir: deps.dataDir, fs, log });
  const note = await takeCrashNote(deps.dataDir, fs);
  const next = note === null ? null : afterCrash(note, pluginsSectionOf(deps.settings.read()));
  if (note !== null && next !== null) {
    deps.log.warn({ named: note.named, safeStart: next.off.size === 0 }, 'plugins.crash-note');
  }
  if (next?.section !== undefined && next.section !== null) {
    await deps.settings.update('plugins', next.section);
  }
  const enabled = enabledPluginsOf(deps.settings.read(), deps);
  return next === null
    ? enabled
    : { ...enabled, off: new Map([...(enabled.off ?? []), ...next.off]) };
};

/** R17: the fatal path's port, attached before any import; it names every plugin whose import had started when it writes. */
export const crashNoteFor =
  (deps: {
    readonly dataDir: string;
    readonly clock: Pick<Clock, 'nowMs' | 'monoMs'>;
    readonly startedMono: number;
    readonly loaded: () => readonly string[];
  }) =>
  async (error: Error): Promise<void> =>
    writeCrashNote(
      deps.dataDir,
      crashNoteOf({
        error,
        dataDir: deps.dataDir,
        atUtc: new Date(deps.clock.nowMs()).toISOString(),
        uptimeMs: Math.max(0, Math.round(deps.clock.monoMs() - deps.startedMono)),
        loaded: deps.loaded(),
      }),
      createFsAdapter(),
    );
export type PluginStepParts = {
  readonly entries: readonly PluginEntry[];
  readonly rows: readonly RegistryRow[];
  readonly app: FastifyInstance;
  readonly logger: FastifyBaseLogger;
  readonly clock: Clock;
  readonly store: Pick<BaseContext['store'], 'meta' | 'archive'>;
  readonly bus: Pick<Bus, 'contextFor'>;
  readonly registry: () => JobRegistry | null;
  readonly families: FamilyTable | null;
  readonly commands: () => CommandRegistry | null;
  /** R25, R27: the modules' peers once they registered (the bank's acquire and observe, the held league list). */
  readonly peers: () => Peers | null;
  /** D-S48-13, review C1: the loader's one check of a plugin's own identities. */
  readonly holds: LoadedPlugins['holds'];
  readonly settings: () => SettingsDoc;
  readonly onStop: (closer: Closer) => void;
  /** R13: each plugin's hashed Hub page. */
  readonly pages: ReadonlyMap<string, string>;
  /** R31: the hashed URL of a plugin's served file. */
  readonly urlOf: PluginUrlOf;
  /** R12: the data folder GET /v1/plugins names. */
  readonly dataDir: string;
};

// R25, R44: the bank as a built-in module reaches it (`peers.bankAcquire` and the rest), null while none registered.
const bankOf = (peers: Peers | null): PluginBank | null => {
  const acquire = peers?.bankAcquire;
  const observe = peers?.bankObserve;
  const accessRestored = peers?.bankAccessRestored;
  return acquire === undefined || observe === undefined || accessRestored === undefined
    ? null
    : { acquire, observe, accessRestored };
};

const statusOf = (entry: PluginEntry): BaseContext['status'] => ({
  fail: (error) => {
    entry.row.fail(error.message);
  },
  off: (reason) => {
    entry.row.off(reason);
  },
});

/** R11: every row in load order, token required (the root guard). */
const routePluginRows = (
  app: PluginStepParts['app'],
  parts: Pick<PluginStepParts, 'entries' | 'pages' | 'urlOf' | 'dataDir'>,
): void => {
  const { entries, pages, urlOf, dataDir } = parts;
  app.route({
    method: 'GET',
    url: '/v1/plugins',
    schema: { response: { 200: PluginsAnswerSchema, ...GUARD_REPLIES, 500: ApiErrorSchema } },
    handler: async () =>
      Promise.resolve({
        ok: true,
        plugins: entries.map((e) =>
          pluginRowOf(e, pages.get(e.name) ?? null, slotRowsOf(e, entries, urlOf)),
        ),
        dataDir,
      }),
  });
};

/** R27, R29, R35, R39, R45: what a plugin asks of the peers, at each call: a provider may register later or never. */
const peerReadsOver = (
  peers: PluginStepParts['peers'],
): Pick<PluginContextParts, 'leagues' | 'build' | 'characters' | 'buildSite' | 'uniquePrices'> => ({
  leagues: (game) => peers()?.leagueList?.(game) ?? null,
  build: (game) => peers()?.loadedBuild?.(game) ?? null,
  characters: (game) => peers()?.characters?.(game) ?? [],
  buildSite: () => peers()?.agentDoors?.buildSite ?? null,
  uniquePrices: (game, names) =>
    peers()?.uniquePrices?.(game, names) ?? { state: 'off', league: null },
});

/** D-S48-8: each loaded plugin's register on its own; their stops run before every built-in module's (R10). */
export const runPluginStep = async (parts: PluginStepParts): Promise<void> => {
  const { logger, clock } = parts;
  const log = {
    warn: (fields: Readonly<Record<string, unknown>>, line: string) => {
      logger.warn(fields, line);
    },
  };
  routePluginRows(parts.app, parts);
  // R14: before any plugin registers, so a plugin route that clashes with them fails that plugin alone.
  registerPluginOverlayFiles(parts.app, { entries: parts.entries, log });
  const stops = await registerPlugins({
    entries: parts.entries,
    moduleRows: parts.rows,
    openStore: async (entry) => {
      await createFsAdapter().makeDir(entry.dataDir);
      const folder = entry.found.manifest?.migrations;
      return openPluginStore(
        {
          name: entry.name,
          dataDir: entry.dataDir,
          migrations: folder === undefined ? null : join(entry.found.dir, folder),
        },
        { nowMs: clock.nowMs, logger },
      );
    },
    contextFor: (entry, pluginStore) => {
      const module = `plugin.${entry.name}`;
      if (entry.host === null) {
        throw new Error(`plugin ${entry.name} has no host`);
      }
      return issuePluginContext({
        name: entry.name,
        app: parts.app,
        logger,
        clock,
        status: statusOf(entry),
        jobs: jobsContextOf(module, parts.registry),
        bus: parts.bus.contextFor(module),
        store: parts.store,
        pluginStore,
        host: entry.host,
        families: parts.families,
        commands: parts.commands,
        bank: () => bankOf(parts.peers()),
        holds: parts.holds(entry.name),
        ...peerReadsOver(parts.peers),
      });
    },
    settingsFor: (name) => parts.settings()[`plugin.${name}`],
    clock,
    log,
  });
  if (stops.length > 0) {
    parts.onStop({
      what: 'plugins',
      boundMs: pluginStopBoundMs(stops.length),
      close: async () => stopPlugins(stops, { clock, log }),
    });
  }
};
