// Test kit of the plugin loader's tests (S48, S27): a hand-driven clock, temp data folders with plugin folders written into them, plugin objects and the loader over them. Test code only: nothing in the daemon imports it.
// eslint-disable-next-line no-restricted-imports -- the tests build and remove their own temp data folders
import { access, cp, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
// eslint-disable-next-line no-restricted-imports -- one real turn of the event loop between hand-driven clock steps
import { setImmediate as onMacrotask } from 'node:timers/promises';
import type { LocalModuleHost, LocalModuleParts, TransportIdentity } from '@exile-workbench/trade';
import {
  discoverPlugins,
  loadPlugins,
  type EnabledPlugins,
  type LoadedPlugins,
  type PluginsDeps,
} from './plugins.ts';

export const A1: TransportIdentity = { id: 'a-1', account: 'x#1', exit: 'proxied' } as const;
export const A2: TransportIdentity = { id: 'a-2', account: 'y#2', exit: 'proxied' } as const;
/** A caught message no log line, row or error may hold. */
export const CAUGHT = 'caught0message';

type Line = { readonly line: string; readonly fields: Readonly<Record<string, unknown>> };

export const handClock = () => {
  const state = { now: 0 };
  const timers = new Set<{ readonly at: number; readonly fn: () => void }>();
  return {
    clock: {
      monoMs: () => state.now,
      setTimer: (ms: number, fn: () => void) => {
        const timer = { at: state.now + ms, fn };
        timers.add(timer);
        return () => {
          timers.delete(timer);
        };
      },
    },
    advance: (ms: number): void => {
      state.now += ms;
      for (const timer of [...timers].filter((t) => t.at <= state.now)) {
        timers.delete(timer);
        timer.fn();
      }
    },
    pending: () => timers.size,
  };
};

export const partsOf = (
  identities: readonly unknown[],
  extra: Partial<LocalModuleParts> = {},
): Readonly<Record<string, unknown>> => ({
  transports: identities.map((identity) => ({
    identity,
    send: async () => Promise.reject(new Error('never sent')),
  })),
  stop: async () => Promise.resolve(),
  ...extra,
});

export const tempFolders = () => {
  const dirs: string[] = [];
  return {
    make: async (): Promise<string> => {
      const dir = await mkdtemp(join(tmpdir(), 'ew-plugins-'));
      dirs.push(dir);
      return dir;
    },
    clean: async (): Promise<void> => {
      await Promise.all(
        dirs.splice(0).map(async (dir) => rm(dir, { recursive: true, force: true })),
      );
    },
  };
};

/** A manifest of the made-up plugin `name` (R19: fixtures name no real plugin). */
export const manifestOf = (name: string, extra: Readonly<Record<string, unknown>> = {}) => ({
  name,
  version: '1.0.0',
  api: 1,
  entry: 'index.mjs',
  ...extra,
});

/** A plugin folder: its manifest as a value (written as JSON) or as the file's whole text. */
export type PlantedPlugin = { readonly folder: string; readonly manifest: unknown };

export const plantPlugins = async (
  dataDir: string,
  plugins: readonly PlantedPlugin[],
): Promise<void> => {
  for (const { folder, manifest } of plugins) {
    const dir = join(dataDir, 'plugins', folder);
    await mkdir(dir, { recursive: true });
    const text = typeof manifest === 'string' ? manifest : JSON.stringify(manifest);
    await writeFile(join(dir, 'plugin.json'), text);
  }
};

/** Files of one plugin folder by their path inside it (a migration, a page). */
export const plantPluginFiles = async (
  dataDir: string,
  folder: string,
  files: Readonly<Record<string, string>>,
): Promise<void> => {
  for (const [path, text] of Object.entries(files)) {
    const file = join(dataDir, 'plugins', folder, path);
    await mkdir(join(file, '..'), { recursive: true });
    await writeFile(file, text);
  }
};

/** A fixture plugin folder (apps/daemon/test/fixtures/plugins) copied into the data folder's plugins\, for the runtime's own import. */
export const copyFixturePlugin = async (dataDir: string, folder: string): Promise<void> => {
  const from = join(import.meta.dirname, '..', '..', 'test', 'fixtures', 'plugins', folder);
  await cp(from, join(dataDir, 'plugins', folder), { recursive: true });
};

/** One file under the data folder, its folders made. */
export const plantFile = async (dataDir: string, path: string, text: string): Promise<void> => {
  const file = join(dataDir, path);
  await mkdir(join(file, '..'), { recursive: true });
  await writeFile(file, text);
};

/** A file of the repo copied into a temp folder under its own name. */
export const copyIn = async (from: string, dir: string): Promise<void> => {
  await cp(from, join(dir, basename(from)));
};

/** Whether a file is there: the tests read a plugin's data folder back. */
export const exists = async (path: string): Promise<boolean> =>
  access(path).then(
    () => true,
    () => false,
  );

/** Every planted plugin's name enabled at its manifest version 1.0.0. */
export const enabling = (
  names: readonly string[],
  mode: EnabledPlugins['mode'] = 'normal',
): EnabledPlugins => ({
  mode,
  enabled: new Map(names.map((name) => [name, { version: '1.0.0' }])),
});

/** The loader over a new data folder holding `plugins`, built-in names `builtIn`. */
export const rigOf = async (
  temp: ReturnType<typeof tempFolders>,
  plugins: readonly PlantedPlugin[],
  builtIn: readonly string[] = ['bank', 'trade'],
) => {
  const dataDir = await temp.make();
  await plantPlugins(dataDir, plugins);
  const hand = handClock();
  const lines: Line[] = [];
  const write = (fields: Readonly<Record<string, unknown>>, line: string): void => {
    lines.push({ line, fields });
  };
  const log: PluginsDeps['log'] = { info: write, warn: write };
  const imported: string[] = [];
  const started: string[] = [];
  /** Loads with each plugin's entry answered by the function its folder keys; null = the real import. */
  const load = async (
    files: Readonly<Record<string, () => unknown>> | null,
    enabled: EnabledPlugins = enabling(plugins.map((p) => p.folder)),
    extra: Pick<PluginsDeps, 'moveData'> = {},
  ): Promise<LoadedPlugins> =>
    loadPlugins(
      {
        dataDir,
        clock: hand.clock,
        log,
        dpapi: () => ({ protect: (b) => b, unprotect: (b) => b }),
        version: '0.1.0',
        ownSession: async () => Promise.resolve({ ok: false, error: 'missing' }),
        ownTransport: () => {
          throw new Error('no own transport here');
        },
        ownAccount: () => null,
        canJoin: () => true,
        accountOfPage: (page) => page,
        onImport: (name) => {
          started.push(name);
        },
        ...extra,
        importModule:
          files === null
            ? undefined
            : async (url) => {
                const folder = decodeURIComponent(url.split('/').at(-2) ?? '');
                imported.push(folder);
                return Promise.resolve(files[folder]?.());
              },
      },
      await discoverPlugins(dataDir, new Set(builtIn)),
      enabled,
    );
  const named = (line: string): readonly Readonly<Record<string, unknown>>[] =>
    lines.filter((l) => l.line === line).map((l) => l.fields);
  const failed = (): readonly unknown[] =>
    named('plugin.failed').map((fields) => [fields['plugin'], fields['rule']]);
  return { dataDir, hand, lines, log, imported, started, load, named, failed };
};

export const pluginOf = (
  name: string,
  transports: (host: LocalModuleHost) => unknown,
): Readonly<Record<string, unknown>> => ({
  default: { name, transports },
});

export const answering =
  (name: string, parts: unknown): (() => unknown) =>
  () =>
    pluginOf(name, async () => Promise.resolve(parts));

/** One turn of the event loop: every chain of settled promises has run. */
export const turn = async (): Promise<void> => onMacrotask();
