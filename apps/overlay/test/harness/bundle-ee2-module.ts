// Bundles one module of a patched EE2 tree for Node and loads it (S6 R4 and the later patch tests): bundleFrom resolves EE2's @/ and @ipc/ paths in the tree, swaps in the caller's aliases (stubs) and runs EE2 on game-data's module-local fetch and document.
import { createRequire } from 'node:module';
import { basename, extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { insideRoot } from '@exile-workbench/config/testing';
import { build, type Plugin } from 'esbuild';

/** Import specifier -> absolute file, for imports made inside the tree (EE2's IPC, TradeData, Cache stubs). */
type Aliases = Readonly<Record<string, string>>;

/** The loaded bundle's exports, untyped past the bundle edge: each test narrows what it reads. */
export type BundledModule = Readonly<Record<string, unknown>>;

const repoRoot = (): string => fileURLToPath(new URL('../../../../', import.meta.url));

/** EE2's import.meta.env members on the inject file's ee2Env, as the game-data core bundle maps them (S6 R14). */
/** Our modules the patched APT main imports from its shortcuts folder (apt/0004): every bundle of it needs them. */
export const OWN_MAIN_ALIASES = {
  '../../../../../../apps/overlay/src/adapters/clipboard-changes': join(
    repoRoot(),
    'apps',
    'overlay',
    'src',
    'adapters',
    'clipboard-changes.ts',
  ),
  '../../../../../../apps/overlay/src/main/item-copy': join(
    repoRoot(),
    'apps',
    'overlay',
    'src',
    'main',
    'item-copy.ts',
  ),
  '../../../../../../apps/overlay/src/main/set-clipboard': join(
    repoRoot(),
    'apps',
    'overlay',
    'src',
    'main',
    'set-clipboard.ts',
  ),
} as const satisfies Aliases;

const ENV_DEFINES = {
  'import.meta.env.BASE_URL': 'ee2Env.baseUrl',
  'import.meta.env.DEV': 'false',
  'import.meta.env.PROD': 'true',
  'import.meta.env.MODE': '"production"',
  // A CommonJS bundle has no import.meta: the banner sets the bundle's own file URL.
  'import.meta.url': '__ewBundleUrl',
} as const;

const BANNER = 'var __ewBundleUrl = require("node:url").pathToFileURL(__filename).href;';

/**
 * The caller's aliases first, then EE2's own path aliases (renderer/tsconfig.json), for importers in the tree only. A stubbed
 * package is stubbed for our modules beside the tree too: the real electron, bundled, looks for its program beside the bundle.
 */
const treeResolve = (treeDir: string, aliases: Aliases): Plugin => ({
  name: 'ee2-tree',
  setup(b) {
    const roots = [
      ['@/', join(treeDir, 'renderer', 'src')],
      ['@ipc/', join(treeDir, 'ipc')],
      ['@ew/poe2-panel/', join(repoRoot(), 'apps', 'overlay', 'src', 'poe2-panel')],
      ['@ew/poe1-adapter/', join(repoRoot(), 'apps', 'overlay', 'src', 'poe1-adapter')],
    ] as const;
    b.onResolve({ filter: /.*/ }, async (args) => {
      const isInside = insideRoot(treeDir, args.importer);
      const alias = aliases[args.path];
      if (alias !== undefined && (isInside || !args.path.startsWith('.'))) {
        return { path: alias };
      }
      if (!isInside) {
        return undefined;
      }
      const root = roots.find(([prefix]) => args.path.startsWith(prefix));
      return root === undefined
        ? undefined
        : b.resolve(`./${args.path.slice(root[0].length)}`, {
            resolveDir: root[1],
            kind: args.kind,
          });
    });
  },
});

/**
 * Bundles entry (a path relative to treeDir) with its imports into <treeDir>/.ew-bundle/<name>.cjs and loads it; the
 * bundle's data folder is that folder. `defines` adds build-time constants beside EE2's env, as a product build
 * defines them (build-overlay.mjs EW_OVERLAY_VERSION).
 */
export const bundleWith = async (
  treeDir: string,
  entry: string,
  { aliases, defines = {} }: { readonly aliases: Aliases; readonly defines?: Aliases },
): Promise<BundledModule> => {
  const root = repoRoot();
  const outfile = join(treeDir, '.ew-bundle', `${basename(entry, extname(entry))}.cjs`);
  await build({
    entryPoints: [join(treeDir, entry)],
    outfile,
    bundle: true,
    format: 'cjs',
    platform: 'node',
    logLevel: 'error',
    nodePaths: [join(root, 'apps', 'overlay', 'node_modules')],
    // The UI the imported modules pull in: the module under test renders none of it.
    loader: { '.vue': 'empty', '.css': 'empty', '.png': 'empty', '.svg': 'empty' },
    define: { ...ENV_DEFINES, ...defines },
    banner: { js: BANNER },
    inject: [join(root, 'packages', 'game-data', 'build', 'inject-globals.ts')],
    plugins: [treeResolve(treeDir, aliases)],
  });
  const loaded: unknown = createRequire(import.meta.url)(outfile);
  if (typeof loaded !== 'object' || loaded === null) {
    throw new Error(`bundleFrom: ${outfile} exports no object`);
  }
  return { ...loaded };
};

/** bundleWith with aliases only. */
export const bundleFrom = async (
  treeDir: string,
  entry: string,
  aliases: Aliases,
): Promise<BundledModule> => bundleWith(treeDir, entry, { aliases });
