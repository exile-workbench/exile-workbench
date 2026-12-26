// Plugins (S48 R1-R4, R10, R21, D-S48-8, ADR-0013): the one reader of `<dataDir>\plugins\`, the enable check, the one computed import, the shape check and the transports against S27's one 2000 ms timer, the rows and the stops.
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseJsonText, type BankIdentitiesAnswer } from '@exile-workbench/contracts';
import {
  MAX_PLUGIN_MANIFEST_BYTES,
  MAX_PLUGINS,
  parsePluginManifest,
  PLUGIN_APIS,
  type PluginManifest,
} from '@exile-workbench/contracts/plugins';
import {
  SEND_ABORT,
  type Dpapi,
  type LocalModuleHost,
  type TransportChooser,
} from '@exile-workbench/trade';
import { createFsAdapter, type FsAdapter } from '../adapters/fs.ts';
import { definePlugin, type LoadedPlugin } from '../define-plugin.ts';
import { attempt, broken, type Step } from './attempt.ts';
import { combinedChooser, uniqueIdentities } from './plugin-chooser.ts';
import {
  createLocalModuleHost,
  type AttachedBank,
  type LocalModuleHostParts,
} from './plugin-host.ts';
import { loadedRow, rowState, type PluginRowState } from './plugin-rows.ts';
import { moveLocalData } from './plugins-migration.ts';
import { checkedParts, holdsIn, stopArrived, type ReadyModule } from './plugin-transports.ts';

/** D-S48-10: the code folders and, apart, the data folders. */
const PLUGINS_FOLDER = 'plugins';

/** R18: `<dataDir>\plugins\`, named here alone; the crash note matches stacks against it. */
export const pluginsFolderOf = (dataDir: string): string => join(dataDir, PLUGINS_FOLDER);
const PLUGIN_DATA_FOLDER = 'plugin-data';
const MANIFEST_FILE = 'plugin.json';
/** S27 R5: one timer for every plugin's import, shape check and transports. */
const LOAD_BOUND_MS = 2000;

/** R21: why no plugin is imported this start, or `normal`. */
type PluginMode = 'normal' | 'safe-start' | 'no-plugins';

export type EnabledPlugins = {
  readonly mode: PluginMode;
  /** D-S48-7: the `plugins` section's enabled names with their recorded versions. */
  readonly enabled: ReadonlyMap<string, { readonly version: string }>;
  /** R17: plugins held off this start with their row's reason (a crash note named them). */
  readonly off?: ReadonlyMap<string, string>;
};

/** One folder of `plugins\`, read and judged before the server exists (D-S48-8). */
export type FoundPlugin = {
  readonly folder: string;
  readonly dir: string;
  readonly manifest: PluginManifest | null;
  readonly problem: string | null;
};

/** One plugin past the load phase: its row's state so far, and what the register step needs. */
export type PluginEntry = {
  readonly found: FoundPlugin;
  readonly name: string;
  /** The register step and the context's `status` move it. */
  readonly row: PluginRowState;
  readonly notice: string | null;
  readonly dataDir: string;
  readonly plugin: LoadedPlugin | null;
  readonly parts: ReadyModule | null;
  /** S27's host over the plugin's data folder, null when it did not load. */
  readonly host: LocalModuleHost | null;
};

type BankRow = BankIdentitiesAnswer['modules'][number];

export type LoadedPlugins = {
  /** Every found plugin in load order. */
  readonly entries: readonly PluginEntry[];
  /** S27's bank rows: the plugins that hand transports. */
  readonly rows: readonly BankRow[];
  /** The ready transport parts, in load order. */
  readonly ready: readonly ReadyModule[];
  readonly chooser: TransportChooser | null;
  readonly attach: (bank: AttachedBank) => void;
  readonly endReads: () => void;
  /** Review C1: the one check whether an identity is one a plugin's `transports` handed. */
  readonly holds: (plugin: string) => (identity: string) => boolean;
};

export type PluginsDeps = Omit<
  LocalModuleHostParts,
  'name' | 'bank' | 'dpapi' | 'holds' | 'stopping' | 'dataDir'
> & {
  readonly dataDir: string;
  readonly dpapi: () => Dpapi;
  /** S27 R8: whether an own transport will stand, so a plugin's transports can join. */
  readonly canJoin: () => boolean;
  /** Absent = the runtime's own import of a file URL. */
  readonly importModule?: ((url: string) => Promise<unknown>) | undefined;
  /** R17: each plugin's name as its import starts, so the crash note can name it. */
  readonly onImport?: ((name: string) => void) | undefined;
  /** The test seam of S27's data move (R16); absent = `moveLocalData` on the disk. */
  readonly moveData?: typeof moveLocalData | undefined;
};

const byCodeUnit = (a: string, b: string): number => (a < b ? -1 : Number(a > b));

// ADR-0013, S48 R18: the daemon's one computed import, of an entry a checked manifest names inside its own plugin folder.
const importFile = async (url: string): Promise<unknown> => import(url);

const failedFound = (folder: string, dir: string, problem: string): FoundPlugin => ({
  folder,
  dir,
  manifest: null,
  problem,
});

const readManifest = async (fs: FsAdapter, folder: string, dir: string): Promise<FoundPlugin> => {
  const path = join(dir, MANIFEST_FILE);
  if ((await fs.kind(path)) !== 'file') {
    return failedFound(folder, dir, 'manifest missing');
  }
  if ((await fs.fileSize(path)) > MAX_PLUGIN_MANIFEST_BYTES) {
    return failedFound(folder, dir, 'manifest over 16 KiB');
  }
  const text = await attempt('manifest not UTF-8 JSON', async () =>
    new TextDecoder('utf-8', { fatal: true }).decode(await fs.readBytes(path)),
  );
  const json = text.ok ? parseJsonText(text.value) : null;
  if (json === null || !json.ok) {
    return failedFound(folder, dir, 'manifest not UTF-8 JSON');
  }
  const manifest = parsePluginManifest(json.value);
  if (!manifest.ok) {
    const issue = manifest.error.issues[0];
    const where = issue?.path.map(String).join('.') ?? '';
    return failedFound(folder, dir, `manifest: ${where} ${issue?.message ?? ''}`.trim());
  }
  return { folder, dir, manifest: manifest.value, problem: null };
};

type Taken = { readonly seen: ReadonlySet<string>; readonly builtIn: ReadonlySet<string> };

const nameProblem = (name: string, folder: string, taken: Taken): string | null => {
  if (taken.seen.has(name)) {
    return 'name repeated';
  }
  if (taken.builtIn.has(name)) {
    return 'name of a built-in module';
  }
  return name === folder ? null : 'manifest name is not the folder name';
};

// R3: a repeated name or a built-in module's name fails the later folder; then the name must be its folder's.
const judgeNames = (found: readonly FoundPlugin[], builtIn: ReadonlySet<string>): FoundPlugin[] => {
  const seen = new Set<string>();
  return found.map((one) => {
    const name = one.manifest?.name;
    if (name === undefined) {
      return one;
    }
    const problem = nameProblem(name, one.folder, { seen, builtIn });
    seen.add(name);
    return problem === null ? one : { ...one, manifest: null, problem };
  });
};

/** R1, R3: the direct child folders of `<dataDir>\plugins\` in code-unit order, at most 16; a file there is no row. */
export const discoverPlugins = async (
  dataDir: string,
  builtIn: ReadonlySet<string>,
  fs: FsAdapter = createFsAdapter(),
): Promise<readonly FoundPlugin[]> => {
  const root = join(dataDir, PLUGINS_FOLDER);
  if ((await fs.kind(root)) !== 'dir') {
    return [];
  }
  const names = (await fs.listNames(root)).toSorted(byCodeUnit);
  const found: FoundPlugin[] = [];
  for (const folder of names) {
    const dir = join(root, folder);
    const kind = await fs.kind(dir);
    if (kind === 'file' || kind === 'absent') {
      continue;
    }
    if (kind === 'other') {
      found.push(failedFound(folder, dir, 'a junction or link, refused'));
    } else if (found.length >= MAX_PLUGINS) {
      found.push(failedFound(folder, dir, 'more than 16 plugins'));
    } else {
      found.push(await readManifest(fs, folder, dir));
    }
  }
  return judgeNames(found, builtIn);
};

const offOrFailed = (found: FoundPlugin, enabled: EnabledPlugins) => {
  const { manifest } = found;
  if (manifest === null) {
    return { state: 'failed', error: found.problem } as const;
  }
  if (enabled.mode !== 'normal') {
    return {
      state: 'off',
      error: enabled.mode === 'safe-start' ? 'safe start' : '--no-plugins',
    } as const;
  }
  const crashed = enabled.off?.get(manifest.name);
  if (crashed !== undefined) {
    return { state: 'off', error: crashed } as const;
  }
  if (!enabled.enabled.has(manifest.name)) {
    return { state: 'off', error: 'not enabled' } as const;
  }
  return PLUGIN_APIS.includes(manifest.api)
    ? null
    : ({
        state: 'failed',
        error: `api ${String(manifest.api)} not served (serves ${PLUGIN_APIS.join(', ')})`,
      } as const);
};

const noticeOf = (manifest: PluginManifest | null, enabled: EnabledPlugins): string | null => {
  const recorded = manifest === null ? undefined : enabled.enabled.get(manifest.name)?.version;
  return recorded === undefined || manifest === null || recorded === manifest.version
    ? null
    : `version changed: ${recorded} -> ${manifest.version}`;
};

type Loaded = {
  readonly plugin: LoadedPlugin;
  readonly parts: ReadyModule | null;
  readonly host: LocalModuleHost;
};

type Loading = {
  readonly found: FoundPlugin;
  readonly manifest: PluginManifest;
  readonly dataDir: string;
  /** Whether the outcome is settled: a step settling after it changes nothing. */
  readonly closed: () => boolean;
  readonly close: (outcome: Step<Loaded>) => void;
  readonly done: Promise<Step<Loaded>>;
};

const loadingOf = (found: FoundPlugin, manifest: PluginManifest, dataDir: string): Loading => {
  const done = Promise.withResolvers<Step<Loaded>>();
  let closed = false;
  return {
    found,
    manifest,
    dataDir,
    closed: () => closed,
    close: (outcome) => {
      closed = true;
      done.resolve(outcome);
    },
    done: done.promise,
  };
};

type HostFor = (loading: Loading) => Promise<ReturnType<typeof createLocalModuleHost>>;

// R4: import, shape, data folder, transports; each step's rule names it. A step settling after the bound changes nothing.
const loadOne = async (deps: PluginsDeps, loading: Loading, hostFor: HostFor): Promise<void> => {
  const url = pathToFileURL(join(loading.found.dir, loading.manifest.entry)).href;
  deps.onImport?.(loading.manifest.name);
  const file = await attempt('import', async () => (deps.importModule ?? importFile)(url));
  if (loading.closed()) {
    return;
  }
  if (!file.ok) {
    loading.close(file);
    return;
  }
  const exported: unknown =
    typeof file.value === 'object' && file.value !== null
      ? Reflect.get(file.value, 'default')
      : null;
  const defined = definePlugin(exported, loading.manifest.name);
  if (!defined.ok) {
    loading.close(broken(defined.error));
    return;
  }
  const plugin = defined.value;
  // R16: S27's folder moves before the host makes the new one and before transports run; never after the bound.
  const move = deps.moveData ?? moveLocalData;
  const moved = await move(deps.dataDir, loading.manifest.name, createFsAdapter());
  if (loading.closed()) {
    return;
  }
  if (!moved.ok) {
    loading.close(broken(`data folder move: ${moved.error}`));
    return;
  }
  const host = await attempt('data folder', async () => hostFor(loading));
  if (loading.closed()) {
    return;
  }
  if (!host.ok) {
    loading.close(host);
    return;
  }
  const transports = plugin.transports;
  if (transports === null || !deps.canJoin()) {
    loading.close({ ok: true, value: { plugin, parts: null, host: host.value } });
    return;
  }
  const parts = await attempt('transports: threw', async () => transports(host.value));
  if (!parts.ok) {
    loading.close(parts);
    return;
  }
  const checked = checkedParts(plugin.name, parts.value);
  if (loading.closed() || !checked.ok) {
    stopArrived(parts.value);
  }
  loading.close(
    checked.ok
      ? { ok: true, value: { plugin, parts: checked.value, host: host.value } }
      : broken(`transports: ${checked.error.rule}`),
  );
};

type HostLink = { bank: AttachedBank | null; readonly held: Map<string, readonly string[]> };

const hostForOf =
  (deps: PluginsDeps, link: HostLink, stopping: AbortSignal): HostFor =>
  async (loading) => {
    const name = loading.manifest.name;
    await createFsAdapter().makeDir(loading.dataDir);
    const plugin = { plugin: name };
    return createLocalModuleHost({
      ...deps,
      log: {
        info: (fields, line) => {
          deps.log.info({ ...fields, ...plugin }, line);
        },
        warn: (fields, line) => {
          deps.log.warn({ ...fields, ...plugin }, line);
        },
      },
      dataDir: loading.dataDir,
      name,
      dpapi: deps.dpapi(),
      bank: () => link.bank,
      stopping,
      holds: holdsIn(link.held)(name),
    });
  };

const entryOf = (found: FoundPlugin, enabled: EnabledPlugins, dataDir: string) => {
  const name = found.manifest?.name ?? found.folder;
  return {
    found,
    name,
    notice: noticeOf(found.manifest, enabled),
    dataDir: join(dataDir, PLUGIN_DATA_FOLDER, name),
  };
};

// S27 R5: one timer bounds every load; a load that throws past its own catch is an import failure.
const loadAll = async (deps: PluginsDeps, loadings: readonly Loading[], hostFor: HostFor) => {
  const cancel =
    loadings.length === 0
      ? () => undefined
      : deps.clock.setTimer(LOAD_BOUND_MS, () => {
          for (const loading of loadings.filter((l) => !l.closed())) {
            loading.close(broken('no answer in 2000 ms'));
          }
        });
  for (const loading of loadings) {
    loadOne(deps, loading, hostFor).catch(() => {
      loading.close(broken('import'));
    });
  }
  const outcomes = await Promise.all(
    loadings.map(async (l) => ({ name: l.manifest.name, outcome: await l.done })),
  );
  cancel();
  return outcomes;
};

// S27's bank rows: every enabled plugin that hands transports, and every enabled one that failed before it could say.
const bankRows = (entries: readonly PluginEntry[], enabled: EnabledPlugins): BankRow[] =>
  entries
    .filter(
      (e) =>
        (e.plugin !== null && e.plugin.transports !== null) ||
        (e.row.state() === 'failed' &&
          e.plugin === null &&
          enabled.enabled.has(e.name) &&
          e.found.manifest !== null),
    )
    .map((e) => ({
      name: e.name,
      state: e.row.state() === 'ready' ? 'ready' : 'failed',
      error: e.row.error(),
      identities: e.parts?.transports.length ?? 0,
    }));

/** R2, R4, R21: every enabled plugin imported, checked and its transports started against one 2000 ms timer. */
export const loadPlugins = async (
  deps: PluginsDeps,
  found: readonly FoundPlugin[],
  enabled: EnabledPlugins,
): Promise<LoadedPlugins> => {
  const link: HostLink = { bank: null, held: new Map() };
  const reads = new AbortController();
  const hostFor = hostForOf(deps, link, reads.signal);
  const loadings: Loading[] = [];
  const settled = found.map((one) => {
    const base = entryOf(one, enabled, deps.dataDir);
    const judged = offOrFailed(one, enabled);
    if (judged !== null || one.manifest === null) {
      return { base, judged: judged ?? { state: 'failed', error: one.problem }, loading: null };
    }
    const loading = loadingOf(one, one.manifest, base.dataDir);
    loadings.push(loading);
    return { base, judged: null, loading };
  });
  const checked = uniqueIdentities(await loadAll(deps, loadings, hostFor));
  const entries = settled.map(({ base, judged, loading }): PluginEntry => {
    const outcome = loading === null ? null : checked.get(loading.manifest.name);
    const ok = outcome?.ok === true ? outcome.value : null;
    return {
      ...base,
      row: judged === null ? loadedRow(outcome) : rowState(judged.state, judged.error),
      plugin: ok?.plugin ?? null,
      parts: ok?.parts ?? null,
      host: ok?.host ?? null,
    };
  });
  for (const entry of entries) {
    link.held.set(entry.name, entry.parts?.transports.map((t) => t.identity.id) ?? []);
    if (entry.row.state() === 'failed') {
      deps.log.warn({ plugin: entry.name, rule: entry.row.error() }, 'plugin.failed');
    }
  }
  const ready = entries.flatMap((e) => (e.parts === null ? [] : [e.parts]));
  return {
    entries,
    rows: bankRows(entries, enabled),
    ready,
    chooser: combinedChooser(ready, deps),
    attach: (bank) => {
      link.bank = bank;
    },
    endReads: () => {
      reads.abort(SEND_ABORT.stopped);
    },
    holds: holdsIn(link.held),
  };
};
