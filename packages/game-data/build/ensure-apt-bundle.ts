// Builds the APT core bundle for Node (S23 R4, R5) into packages/game-data/generated/apt/ when it is missing or its key
// changed: ensureAptCoreBundle. It patches its own copy of vendor/apt (generated/apt-tree/) with patches/apt/*.patch,
// as apps/overlay/build/build-vendor.mjs does for .build/vendor/, and never reads .build/ (the daemon builds on a clean tree).
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build, type Plugin } from 'esbuild';
import { CORE_BUILD, asciiText, posix, readKey, writeAtomic } from './bundle-files.ts';
import { patchTree, patchesIn } from './patched-tree.ts';

/** The APT imports the bundle replaces, by specifier, with the stub under build/stubs-apt/ that answers no recorded value. */
const APT_STUBS = {
  '@/web/background/IPC': 'stubs-apt/ipc.ts',
  '@/web/background/Prices': 'stubs-apt/prices.ts',
  '@/web/background/Leagues': 'stubs-apt/leagues.ts',
  './Cache': 'stubs/cache.ts',
  // apt/0008's PoE1 mount imports (D-S24X-18): the daemon has no overlay.
  '@ew/poe1-adapter/quick-config': 'stubs-apt/poe1-adapter.ts',
  '@ew/poe1-adapter/register': 'stubs-apt/poe1-adapter.ts',
  '@ew/poe1-adapter/Poe1QuickWidget.vue': 'stubs-apt/poe1-adapter.ts',
} as const;

/** The files whose bytes make the bundle besides the stubs, relative to packages/game-data/build/. */
const SCRIPT_FILES = [
  'bundle-apt-core.ts',
  'ensure-apt-bundle.ts',
  'bundle-files.ts',
  'inject-globals.ts',
  'patched-tree.ts',
] as const;

/** APT's pseudo rules are module-private there: the bundle appends their export, as the EE2 twin does. */
const PSEUDO_FILE = 'web/price-check/filters/pseudo/index.ts';

/** The bundle's entry: APT's init, config, parser, presets, stat filters, pseudo rules and trade request. */
const ENTRY = [
  ['init', 'assets/data/index.ts'],
  ['STAT_BY_REF_V2', 'assets/data/index.ts'],
  ['ITEMS_ITERATOR', 'assets/data/index.ts'],
  ['STATS_ITERATOR', 'assets/data/index.ts'],
  ['updateConfig', 'web/Config.ts'],
  ['parseClipboard', 'parser/Parser.ts'],
  ['createPresets', 'web/price-check/filters/create-presets.ts'],
  ['createExactStatFilters', 'web/price-check/filters/create-stat-filters.ts'],
  ['initUiModFilters', 'web/price-check/filters/create-stat-filters.ts'],
  ['PSEUDO_RULES', PSEUDO_FILE],
  ['filterPseudo', PSEUDO_FILE],
  ['createTradeRequest', 'web/price-check/trade/pathofexile-trade.ts'],
] as const;

/** The English data APT's init reads, relative to renderer/public/data/ (R6: `en` only). */
const DATA_FILES = [
  'item-drop.json',
  'patrons.json',
  'en/items.ndjson',
  'en/stats.ndjson',
  'en/client_strings.js',
  'en/app_i18n.json',
  'en/items-name.index.bin',
  'en/items-ref.index.bin',
  'en/stats-ref.index.bin',
  'en/stats-matcher.index.bin',
] as const;

/** A bundle step that failed: `code` 1 a patch does not apply (named), 2 the step did not run (R5, build-vendor's codes). */
export class AptBundleError extends Error {
  readonly code: 1 | 2;

  constructor(code: 1 | 2, message: string) {
    super(message);
    this.code = code;
  }
}

/** Where the step reads and writes; `root` is the repo (a test passes a temp copy). */
const layout = (root: string) => {
  const gameData = join(root, 'packages', 'game-data');
  const tree = join(gameData, 'generated', 'apt-tree');
  return {
    root,
    build: join(gameData, 'build'),
    out: join(gameData, 'generated', 'apt'),
    tree,
    nodeModules: join(gameData, 'node_modules'),
    source: join(root, 'vendor', 'apt'),
    patchDir: join(root, 'patches', 'apt'),
    src: join(tree, 'renderer', 'src'),
    ipc: join(tree, 'ipc'),
    data: join(tree, 'renderer', 'public', 'data'),
  };
};

type Layout = ReturnType<typeof layout>;

/** The commit vendor/apt stands on: its HEAD, read from the submodule's git dir (2 when it is not checked out). */
const aptPin = (at: Layout): string => {
  const dotGit = join(at.source, '.git');
  if (!existsSync(dotGit)) {
    throw new AptBundleError(2, 'vendor/apt is not checked out. Fix: git submodule update --init');
  }
  const gitDir = /^gitdir: (.+)$/m.exec(readFileSync(dotGit, 'utf8'))?.[1]?.trim();
  const headFile = gitDir === undefined ? join(dotGit, 'HEAD') : resolve(at.source, gitDir, 'HEAD');
  const head = existsSync(headFile) ? readFileSync(headFile, 'utf8').trim() : '';
  if (!/^[0-9a-f]{40}$/.test(head)) {
    throw new AptBundleError(2, `vendor/apt HEAD is "${head}", not a checked-out pin`);
  }
  return head;
};

const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

/** R5: sha256 over the APT pin, the bundle scripts, every stub file and each patch's name and sha256. */
export const aptCoreKey = (root: string): string => {
  const at = layout(root);
  const hash = createHash('sha256').update(`apt ${aptPin(at)}\n`);
  for (const file of [...SCRIPT_FILES, ...Object.values(APT_STUBS)]) {
    hash.update(`${file}\n`).update(readFileSync(join(at.build, file)));
  }
  for (const patch of patchesIn(at.patchDir)) {
    hash.update(`patch ${patch} ${sha256(readFileSync(join(at.patchDir, patch)))}\n`);
  }
  return hash.digest('hex');
};

/** APT's own index writer (`renderer/src/assets/make-index-files.mjs`), run on the copy: the *.index.bin of each language. */
const makeIndexFiles = (at: Layout): void => {
  const script = join(at.src, 'assets', 'make-index-files.mjs');
  // Its own process: Node resolves the script's packages from the copy, whatever loader runs this step.
  const out = spawnSync(process.execPath, [script], {
    cwd: at.tree,
    encoding: 'utf8',
    windowsHide: true,
    timeout: 120_000,
  });
  if (out.error !== undefined || out.status !== 0) {
    const cause =
      out.error?.message ??
      out.stderr.trim().split(String.fromCharCode(10)).slice(0, 6).join(' | ');
    throw new AptBundleError(2, `${script} failed: ${cause}`);
  }
};

/** APT's path aliases (`@/`, `@ipc/`) and the stub table. */
const aptResolve = (at: Layout): Plugin => {
  const stubs = new Map<string, string>(Object.entries(APT_STUBS));
  const inTree = (importer: string): boolean => !relative(at.tree, importer).startsWith('..');
  return {
    name: 'apt-core',
    setup(b) {
      b.onResolve({ filter: /^(@\/|@ipc\/|@ew\/poe1-adapter\/|\.\/Cache$)/ }, async (args) => {
        if (!inTree(args.importer)) {
          return undefined;
        }
        const stub = stubs.get(args.path);
        if (stub !== undefined) {
          return { path: join(at.build, stub) };
        }
        const [prefix, dir] = args.path.startsWith('@/') ? ['@/', at.src] : ['@ipc/', at.ipc];
        return args.path.startsWith(prefix)
          ? b.resolve(`./${args.path.slice(prefix.length)}`, { resolveDir: dir, kind: args.kind })
          : undefined;
      });
      const pseudo = join(at.src, PSEUDO_FILE);
      b.onLoad({ filter: /[\\/]filters[\\/]pseudo[\\/]index\.ts$/ }, (args) =>
        args.path === pseudo
          ? {
              contents: `${readFileSync(args.path, 'utf8')}\nexport { PSEUDO_RULES };\n`,
              loader: 'ts',
              resolveDir: dirname(args.path),
            }
          : undefined,
      );
    },
  };
};

const bundleText = async (at: Layout, nodeModules: string): Promise<string> => {
  const inject = posix(join(at.build, 'inject-globals.ts'));
  const byFile = new Map<string, string[]>();
  for (const [name, file] of ENTRY) {
    byFile.set(file, [...(byFile.get(file) ?? []), name]);
  }
  const contents = [
    ...[...byFile].map(
      ([file, names]) =>
        `export { ${names.join(', ')} } from ${JSON.stringify(posix(join(at.src, file)))};`,
    ),
    `export { fetch as dataFetch, bindData } from ${JSON.stringify(inject)};`,
  ].join('\n');
  const out = await build({
    stdin: { contents, resolveDir: at.src, loader: 'ts' },
    ...CORE_BUILD,
    nodePaths: [nodeModules],
    inject: [inject],
    plugins: [aptResolve(at)],
  });
  const file = out.outputFiles[0];
  if (file === undefined) {
    throw new AptBundleError(2, 'apt core: esbuild wrote no output');
  }
  return asciiText(file.text, 'apt core');
};

/** The repo this file stands in. */
const repoRoot = (): string => fileURLToPath(new URL('../../../', import.meta.url));

/**
 * Builds generated/apt/apt-core.mjs and its English data (data/ beside it) when missing or when the key changed, and
 * answers the bundle's URL. `root` (a temp repo copy in tests) defaults to this repo; `nodeModules` to its game-data's.
 */
export const ensureAptCoreBundle = async (
  opts: { readonly root?: string; readonly nodeModules?: string } = {},
): Promise<URL> => {
  const at = layout(opts.root ?? repoRoot());
  const key = aptCoreKey(at.root);
  const bundlePath = join(at.out, 'apt-core.mjs');
  const keyPath = join(at.out, 'apt-core.key');
  if (readKey(keyPath) !== key || !existsSync(bundlePath)) {
    // The old key goes first: a build that fails after data/ is written leaves no key, so the next run rebuilds.
    rmSync(keyPath, { force: true });
    patchTree({
      source: at.source,
      tree: at.tree,
      patchDir: at.patchDir,
      patches: patchesIn(at.patchDir),
      vendor: 'apt',
      pin: aptPin(at),
      fail: (code, message) => new AptBundleError(code, message),
    });
    // Before the indexes: they hold each line's place in the text.
    for (const file of ['en/items.ndjson', 'en/stats.ndjson']) {
      const path = join(at.data, file);
      writeFileSync(path, asciiText(readFileSync(path, 'utf8'), file));
    }
    makeIndexFiles(at);
    for (const file of DATA_FILES) {
      writeAtomic(join(at.out, 'data', file), readFileSync(join(at.data, file)));
    }
    writeAtomic(bundlePath, await bundleText(at, opts.nodeModules ?? at.nodeModules));
    writeAtomic(keyPath, `${key}\n`);
  }
  return pathToFileURL(bundlePath);
};
