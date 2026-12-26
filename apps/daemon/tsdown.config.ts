// The daemon bundle (S7 R10, R11): dist/daemon.mjs with the version and git revision embedded, native addons and data folders copied beside it, built only beside the pinned node.exe.
// eslint-disable-next-line no-restricted-imports -- the build reads git and checks the pinned node.exe through scripts/fetch-node.mjs
import { execFileSync } from 'node:child_process';
// eslint-disable-next-line no-restricted-imports -- the build copies the runtime packages into dist/
import { cpSync, existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ensureEe2CoreBundle } from '@exile-workbench/game-data/build';
import { ensureAptCoreBundle } from '@exile-workbench/game-data/build-apt';
import { asciiText } from '@exile-workbench/game-data/build-files';
import { defineConfig, type Rolldown } from 'tsdown';
import { z } from 'zod';
import { ensureBackupExe, NATIVE_EXES } from '../../scripts/cargo-legs.mjs';
import { dropRecord, inputsPlugin, loadIds, writeRecord } from '../../scripts/build-inputs.mjs';
import { POB_PLACE_FILE, type PobPlaceFile } from './src/pob-place.ts';
import { PROGRAM, PROGRAM_HASH } from './src/vision-program.ts';

type Addon = {
  readonly package: string;
  readonly from: string;
  /** Resolved from this addon's real folder instead of `from`: a native package another addon loads itself. */
  readonly via?: readonly string[];
  readonly to: string;
  readonly entries: readonly string[];
};
type DataFolder = { readonly from: string; readonly to: string };
type RuntimeCopies = { readonly addons: readonly Addon[]; readonly data: readonly DataFolder[] };

// S18 R29: the grading worker's DuckDB (grading-worker.mjs imports it, daemon.mjs never does). The
// bindings load their native package by name from node_modules/@duckdb/node-bindings/duckdb.js.
const DUCKDB_ADDONS = [
  {
    package: '@duckdb/node-api',
    from: 'packages/store',
    to: 'node_modules/@duckdb/node-api',
    entries: ['package.json', 'LICENSE', 'lib'],
  },
  {
    package: '@duckdb/node-bindings',
    from: 'packages/store',
    via: ['@duckdb/node-api'],
    to: 'node_modules/@duckdb/node-bindings',
    entries: ['package.json', 'duckdb.js', 'LICENSE'],
  },
  {
    package: '@duckdb/node-bindings-win32-x64',
    from: 'packages/store',
    via: ['@duckdb/node-api', '@duckdb/node-bindings'],
    to: 'node_modules/@duckdb/node-bindings-win32-x64',
    entries: ['package.json', 'duckdb.node', 'duckdb.dll', 'LICENSE'],
  },
] as const satisfies readonly Addon[];

// What dist/ needs at run time beside daemon.mjs, paths from the repo root and from dist/. Addons: the
// packages the bundle imports by name (R11). Data: folders read at run time, each where its code finds
// it from daemon.mjs: the migration folders of migrationFolders() (S5 R3), the store's own moved by
// STORE_MIGRATIONS below, and game-data's (S6 R14).
export const runtimeCopies = (): RuntimeCopies => ({
  addons: [
    {
      package: 'better-sqlite3',
      from: 'packages/store',
      to: 'node_modules/better-sqlite3',
      entries: ['package.json', 'LICENSE', 'lib', 'prebuilds'],
    },
    // S3 Task 15's DPAPI binding: koffi's loader finds its native package from
    // node_modules/koffi/src/koffi/ (`require` and `../../../@koromix/koffi-<platform>`), so both sit in dist/node_modules.
    {
      package: 'koffi',
      from: 'packages/trade',
      to: 'node_modules/koffi',
      entries: [
        'package.json',
        'LICENSE.txt',
        'index.js',
        'src/koffi/index.js',
        'src/koffi/src/static.js',
      ],
    },
    // The daemon runs only on the pinned win32-x64 node.exe (S7 R10).
    {
      package: '@koromix/koffi-win32-x64',
      from: 'packages/trade',
      via: ['koffi'],
      to: 'node_modules/@koromix/koffi-win32-x64',
      entries: ['package.json', 'index.js', 'win32_x64/koffi.node'],
    },
    ...DUCKDB_ADDONS,
  ],
  data: [
    { from: 'packages/store/migrations', to: 'migrations/store' },
    { from: 'apps/daemon/src/modules/price/migrations', to: 'modules/price/migrations' },
    { from: 'apps/daemon/src/modules/trade/migrations', to: 'modules/trade/migrations' },
    { from: 'apps/daemon/src/modules/ninja/migrations', to: 'modules/ninja/migrations' },
    { from: 'apps/daemon/src/modules/liquidity/migrations', to: 'modules/liquidity/migrations' },
    { from: 'apps/daemon/src/modules/jobs/migrations', to: 'modules/jobs/migrations' },
    { from: 'apps/daemon/src/modules/shop-watch/migrations', to: 'modules/shop-watch/migrations' },
    {
      from: 'apps/daemon/src/modules/market-watch/migrations',
      to: 'modules/market-watch/migrations',
    },
    {
      from: 'apps/daemon/src/modules/sales-watch/migrations',
      to: 'modules/sales-watch/migrations',
    },
    { from: 'apps/daemon/src/modules/scanner/migrations', to: 'modules/scanner/migrations' },
    { from: 'apps/daemon/src/modules/stash/migrations', to: 'modules/stash/migrations' },
    { from: 'apps/daemon/src/modules/agent/migrations', to: 'modules/agent/migrations' },
    { from: 'apps/daemon/src/modules/builds/migrations', to: 'modules/builds/migrations' },
    // S6 R14: game-data's own tables, EE2's core and its data folder (English data and the *.index.bin
    // ensureEe2CoreBundle writes into generated/data), read beside daemon.mjs (main.ts).
    { from: 'packages/game-data/data/poe2', to: 'data/poe2' },
    { from: 'packages/game-data/generated/data', to: 'data' },
    { from: 'packages/game-data/generated/ee2-core.mjs', to: 'ee2-core.mjs' },
    // S23 R4: PoB1's tier tables, and APT's core with the data it reads in its own folder (main.ts aptBundleUrl).
    { from: 'packages/game-data/data/poe1', to: 'data/poe1' },
    { from: 'packages/game-data/generated/apt/apt-core.mjs', to: 'apt/apt-core.mjs' },
    { from: 'packages/game-data/generated/apt/data', to: 'apt/data' },
    // S40 R1: the engine child's Lua files, read beside pob-engine.mjs (child.ts).
    { from: 'packages/pob/src/engine/lua', to: 'lua' },
    // S18 R29: the truth rule and its lock, read by the grading worker beside daemon.mjs (worker-paths.ts).
    { from: 'docs/grading', to: 'grading' },
  ],
});

// In the bundle import.meta.url is daemon.mjs, so the store's `../migrations` would point outside dist/:
// the one URL is rewritten to the copy above, and a build that does not find it exactly once fails.
const STORE_MIGRATIONS = {
  module: /[\\/]packages[\\/]store[\\/]src[\\/]codegen-schema\.ts$/u,
  source: "new URL('../migrations', import.meta.url)",
  bundled: "new URL('./migrations/store', import.meta.url)",
} as const;

const storeMigrationsPlugin = () => {
  let rewritten = 0;
  return {
    name: 'ew-store-migrations',
    transform: (code: string, id: string): string | null => {
      if (!STORE_MIGRATIONS.module.test(id)) {
        return null;
      }
      const parts = code.split(STORE_MIGRATIONS.source);
      if (parts.length !== 2) {
        throw new Error(
          `${id}: expected ${STORE_MIGRATIONS.source} once, found ${String(parts.length - 1)}`,
        );
      }
      rewritten += 1;
      return parts.join(STORE_MIGRATIONS.bundled);
    },
    buildEnd: (): void => {
      if (rewritten !== 1) {
        throw new Error(
          `the store's migration folder URL was rewritten ${String(rewritten)} times, expected 1`,
        );
      }
    },
  };
};

// S7 R17a: every chunk is ASCII, so the running daemon holds its own source at one byte a character. On the finished
// chunks: the printer that runs after renderChunk writes an escape as its character again.
const asciiPlugin = (): Rolldown.Plugin => ({
  name: 'ew-ascii-source',
  generateBundle: (_options, bundle) => {
    for (const file of Object.values(bundle)) {
      if (file.type === 'chunk') {
        file.code = asciiText(file.code, file.fileName);
      }
    }
  },
});

const bundlePlugins = (onInputs: Parameters<typeof inputsPlugin>[0]) => [
  storeMigrationsPlugin(),
  asciiPlugin(),
  inputsPlugin(onInputs),
];

/** The revision is the commit; a tree with any change or untracked file at build time gets `-dirty`. */
export const formatRevision = (head: string, porcelain: string): string =>
  porcelain.trim() === '' ? head.trim() : `${head.trim()}-dirty`;

const repoRoot = (): string => fileURLToPath(new URL('../../', import.meta.url));

const git = (args: readonly string[]): string =>
  // eslint-disable-next-line sonarjs/no-os-command-from-path -- git is the developer's toolchain on PATH, as in every repo script
  execFileSync('git', ['-C', repoRoot(), ...args], { encoding: 'utf8', windowsHide: true });

// S38 R4: the product's one version, the root package.json's.
const daemonVersion = (): string =>
  z.object({ version: z.string() }).parse(createRequire(import.meta.url)('../../package.json'))
    .version;

/**
 * A package's real folder, resolved from `base`: from its resolved entry up to the package.json that
 * names it, so a package whose `exports` hides package.json (koffi) resolves too.
 */
// A native package with no main (@duckdb/node-bindings-win32-x64) resolves through its package.json.
const resolveEntry = (base: string, name: string): string => {
  const require = createRequire(join(base, 'package.json'));
  try {
    return require.resolve(name);
  } catch {
    return require.resolve(`${name}/package.json`);
  }
};

const packageRoot = (base: string, name: string): string => {
  const entry = resolveEntry(base, name);
  for (let dir = dirname(entry); dir !== dirname(dir); dir = dirname(dir)) {
    const manifest = join(dir, 'package.json');
    if (
      existsSync(manifest) &&
      z.object({ name: z.string() }).safeParse(createRequire(import.meta.url)(manifest)).data
        ?.name === name
    ) {
      return realpathSync(dir);
    }
  }
  throw new Error(`no package.json naming ${name} above ${entry}`);
};

const addonRoot = (repo: string, addon: Addon): string =>
  packageRoot(
    (addon.via ?? []).reduce((base, via) => packageRoot(base, via), join(repo, addon.from)),
    addon.package,
  );

const copyRuntime = (outDir: string): void => {
  const repo = repoRoot();
  for (const addon of runtimeCopies().addons) {
    const root = addonRoot(repo, addon);
    for (const entry of addon.entries) {
      cpSync(join(root, entry), join(outDir, addon.to, entry), {
        recursive: true,
        dereference: true,
      });
    }
  }
  for (const data of runtimeCopies().data) {
    cpSync(join(repo, data.from), join(outDir, data.to), { recursive: true, dereference: true });
  }
};

// The pinned node.exe is checked first: a missing or different one stops the build naming the fix (AC12).
const verifyNode = (): void => {
  execFileSync(process.execPath, [join(repoRoot(), 'scripts', 'fetch-node.mjs'), '--verify'], {
    stdio: 'inherit',
    windowsHide: true,
  });
};

// S14 R29: the Hub's Vite build, run by node over vite.js (a .cmd shim needs a shell, DEP0190); a
// non-zero exit throws and stops the daemon build.
const buildHub = (): void => {
  const hub = join(repoRoot(), 'apps', 'daemon', 'hub');
  execFileSync(process.execPath, [join(hub, 'node_modules', 'vite', 'bin', 'vite.js'), 'build'], {
    cwd: hub,
    stdio: 'inherit',
    windowsHide: true,
  });
};

// S14 R29: the Hub build beside daemon.mjs, where main.ts reads it (`<dist>/hub/`).
const copyHub = (outDir: string): void => {
  cpSync(join(repoRoot(), 'apps', 'daemon', 'hub', 'dist'), join(outDir, 'hub'), {
    recursive: true,
  });
};

type GitState = { readonly revision: string; readonly porcelain: string };

const gitState = (): GitState => {
  const porcelain = git(['status', '--porcelain']);
  return { revision: formatRevision(git(['rev-parse', 'HEAD']), porcelain), porcelain };
};

/**
 * S40 R2: which Path of Building checkouts a daemon of this build runs, the repository's own. The ship build gets no
 * file (D-S40-6): the installer holds no PoB, and the folders of this PC stay out of it.
 */
export const writePobPlace = (
  outDir: string,
  opts: { readonly ship: boolean; readonly vendor?: string },
): boolean => {
  const vendor = opts.vendor ?? join(repoRoot(), 'vendor');
  const dirs = { poe1: join(vendor, 'pob1'), poe2: join(vendor, 'pob2') } as const;
  // Asked first: in a submodule that is not checked out git answers with the commit of this repository.
  const missing = Object.values(dirs).find((dir) => !existsSync(join(dir, 'runtime', 'lua51.dll')));
  if (opts.ship || missing !== undefined) {
    const why = opts.ship ? 'a ship build' : `no Path of Building in ${missing ?? vendor}`;
    process.stderr.write(`dist without ${POB_PLACE_FILE}, its pob module is off: ${why}\n`);
    return false;
  }
  const placeOf = (dir: string): PobPlaceFile['poe1'] => ({
    dir,
    commit: git(['-C', dir, 'rev-parse', 'HEAD']).trim(),
  });
  const place: PobPlaceFile = { poe1: placeOf(dirs.poe1), poe2: placeOf(dirs.poe2) };
  writeFileSync(join(outDir, POB_PLACE_FILE), `${JSON.stringify(place, null, 2)}\n`);
  return true;
};

// S16 R47: what this build read, beside daemon.mjs: its modules, the Hub's (hub/vite.config.ts) and the copied folders.
const recordInputs = (outDir: string, state: GitState, ids: readonly string[]): void => {
  const root = repoRoot();
  writeRecord(outDir, {
    ...state,
    root,
    program: 'apps/daemon/tsdown.config.ts',
    packages: ['apps/daemon', 'apps/daemon/hub'],
    read: [
      ...ids,
      ...loadIds(join(root, '.build', 'hub-inputs.json')),
      ...runtimeCopies().data.map((data) => data.from),
    ],
  });
};

type ExeState = Awaited<ReturnType<typeof ensureBackupExe>>;

/** The exe's file name in native/target/release/ and in dist/ (S9 R33, R46). */
export const BACKUP_EXE = 'ew-backup.exe';

// S9 R46, E26: only the ship build runs cargo, and there a stale exe that cannot be built fails the
// build naming why (both cargo places when cargo is unresolved); every other build only reads the stamp.
const prepareBackupExe = async (opts: { readonly ship: boolean }): Promise<ExeState> => {
  const state = await ensureBackupExe({ build: opts.ship });
  if (opts.ship && state.status !== 'FRESH' && state.status !== 'BUILT') {
    throw new Error(
      `the ship build needs a fresh ${BACKUP_EXE}: ${state.status}: ${state.detail.join(' | ')}`,
    );
  }
  return state;
};

/** S9 R46, S39 R20: dist/ gets the native programs only when their stamp matched or the ship build built them, never stale ones. */
export const copyBackupExe = (state: ExeState | null, outDir: string): boolean => {
  if (state === null || (state.status !== 'FRESH' && state.status !== 'BUILT')) {
    process.stderr.write(
      `dist without a fresh ${BACKUP_EXE} (${state?.status ?? 'not checked'}): a native test or EW_SHIP_BUILD=1 builds it\n`,
    );
    return false;
  }
  for (const name of NATIVE_EXES) {
    cpSync(join(dirname(state.exe), name), join(outDir, name));
  }
  // S39 R20: the daemon runs the vision program only while it is the file this names.
  const hash = createHash('sha256').update(readFileSync(join(outDir, PROGRAM)));
  writeFileSync(join(outDir, PROGRAM_HASH), `${hash.digest('hex')}\n`);
  return true;
};

// The packages daemon.mjs imports by name; a `via` package is loaded by its addon, never by the bundle.
const addonNames = (): string[] =>
  runtimeCopies()
    .addons.filter((addon) => addon.via === undefined)
    .map((addon) => addon.package);

export default defineConfig(() => {
  // eslint-disable-next-line no-restricted-properties -- S9 R46, S40 D-S40-6: the ship build (EW_SHIP_BUILD=1) alone runs cargo and names no PoB
  const ship = process.env['EW_SHIP_BUILD'] === '1';
  // One git state for the define and the record: a commit landing during the build never splits them.
  const state = gitState();
  const moduleIds: string[] = [];
  return {
    // S9 R33, E16: the read worker is its own entry, so a worker thread never evaluates the daemon graph.
    // S18 R29: the grading child's entry, started by the jobs registry on the daemon's node.exe.
    entry: {
      daemon: 'src/main.ts',
      'read-worker': '../../packages/store/src/read-worker/worker.ts',
      'grading-worker': 'src/modules/grading/worker/main.ts',
      // S40 R1: the engine child, one process per Path of Building, forked by the pob module.
      'pob-engine': '../../packages/pob/src/engine/child.ts',
    },
    outDir: 'dist',
    format: 'esm',
    platform: 'node',
    target: 'node24',
    fixedExtension: true,
    clean: true,
    dts: false,
    plugins: bundlePlugins((ids) => moduleIds.push(...ids)),
    deps: {
      neverBundle: addonNames(),
      alwaysBundle: (id: string) =>
        !addonNames().some((name) => id === name || id.startsWith(`${name}/`)),
      onlyBundle: false,
      onlyImport: addonNames(),
    },
    // main.ts declares EW_BUILD; the bundle gets the root package.json's version and the git revision (R10, S38 R4).
    define: {
      EW_BUILD: JSON.stringify({
        version: daemonVersion(),
        revision: state.revision,
      }),
      // S14: ws (the bus) tries the optional native bufferutil and utf-8-validate behind these flags. Set at build time,
      // the tries drop out, so the bundle requires no package it does not ship and ws runs its JS fallback.
      'process.env.WS_NO_BUFFER_UTIL': '"1"',
      'process.env.WS_NO_UTF_8_VALIDATE': '"1"',
    },
    hooks: (hooks) => {
      // The exe's state, read in build:prepare and acted on in build:done.
      const backupExe: { state: ExeState | null } = { state: null };
      hooks.hook('build:prepare', verifyNode);
      // S6 R14: game-data's generated/ (EE2's core and its data) exists before build:done copies it.
      hooks.hook('build:prepare', async () => {
        await ensureEe2CoreBundle();
      });
      // S23 R4: APT's core bundle, rebuilt only when its key changed (R5).
      hooks.hook('build:prepare', async () => {
        await ensureAptCoreBundle();
      });
      hooks.hook('build:prepare', async () => {
        backupExe.state = await prepareBackupExe({ ship });
      });
      hooks.hook('build:prepare', buildHub);
      // Before tsdown empties dist/: a build that fails from here on leaves no record, so the next start rebuilds it (S16 R33).
      hooks.hook('build:prepare', (ctx) => {
        dropRecord(ctx.options.outDir);
      });
      hooks.hook('build:done', (ctx) => {
        copyRuntime(ctx.options.outDir);
        copyHub(ctx.options.outDir);
        copyBackupExe(backupExe.state, ctx.options.outDir);
        writePobPlace(ctx.options.outDir, { ship });
        recordInputs(ctx.options.outDir, state, moduleIds);
      });
    },
  };
});
