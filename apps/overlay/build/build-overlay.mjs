// The unpackaged overlay (S6 R10, R12, Task 23): builds the patched trees, then EE2's renderer into APT main's static
// root (.build/vendor/apt/main/dist/poe2, apt/0003) and APT main into dist/main.js, the layout mount.ts's paths assume,
// and installs the Electron binary when pnpm left it out (electron has no postinstall).
// Usage: node apps/overlay/build/build-overlay.mjs [--root <dir>]. Exit 0 built, 1 a build step failed (named), 2 did not run.
import { execFile, spawnSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import console from 'node:console';
import { createRequire } from 'node:module';
import { dirname, join, posix, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath, URL } from 'node:url';
import { parseArgs } from 'node:util';
import { brandInstall } from './brand-exes.mjs';
import { dropRecord, inputsPlugin, writeRecord } from '../../../scripts/build-inputs.mjs';
import { smallSourceOf, sourceOf, writeBrandIcons } from './brand-icons.mjs';
import { ensureElectron } from './ensure-electron.mjs';
import { compilePanelCss, panelCssPlugin } from './panel-css.mjs';
import { embeddedRevision, gitState } from './start-check.mjs';
import {
  readEe2Tables,
  readSupplement,
  SUPPLEMENT_FILES,
  withSupplement,
} from '@exile-workbench/game-data/build-supplement';
import esbuild from 'esbuild';
import tailwindNesting from 'tailwindcss/nesting/index.js';
import tailwindcss from 'tailwindcss';
import loadTailwindConfig from 'tailwindcss/loadConfig.js';
import { build as viteBuild } from 'vite';

class Refusal extends Error {}
class DidNotRun extends Error {}

/**
 * Each game's renderer folder under APT main's dist/, the static root host-config.ts staticRoot picks by the profile name.
 */
export const RENDERER_DIRS = Object.freeze({ poe1: 'poe1', poe2: 'poe2' });

// APT main's build/script.mjs: the native addons and Electron stay outside the bundle.
const mainExternal = () => ['electron', 'uiohook-napi', 'electron-overlay-window', 'koffi'];

/** The repo this file lives in, or --root. */
const rootArg = () => {
  try {
    const { values } = parseArgs({ options: { root: { type: 'string' } } });
    return resolve(values.root ?? fileURLToPath(new URL('../../../', import.meta.url)));
  } catch (error) {
    throw new DidNotRun(error instanceof Error ? error.message : String(error), { cause: error });
  }
};

/** @param {string} root */
const buildVendor = (root) => {
  const out = spawnSync(
    process.execPath,
    [join(root, 'apps', 'overlay', 'build', 'build-vendor.mjs'), '--root', root],
    { stdio: 'inherit', windowsHide: true },
  );
  if (out.error !== undefined || out.status === 2) {
    throw new DidNotRun(`build-vendor did not run (exit ${String(out.status)})`);
  }
  if (out.status !== 0) {
    throw new Refusal(`build-vendor failed with exit ${String(out.status)}`);
  }
};

/** @param {string} name */
const isPackageEntry = (name) => !name.startsWith('.');

/**
 * The copied trees have no install: each resolves its packages through the overlay's, whose manifest lists APT main's
 * addons and EE2's renderer runtime (Task 1). One junction per package onto its real folder: pnpm's links are
 * relative, so a junction over the whole node_modules would point them outside the store. No admin right needed.
 * @param {{ readonly root: string, readonly tree: string }} link
 */
const linkModules = ({ root, tree }) => {
  const source = join(root, 'apps', 'overlay', 'node_modules');
  if (!existsSync(source)) {
    throw new DidNotRun(`${source} is missing. Fix: pnpm install --frozen-lockfile`);
  }
  const target = join(tree, 'node_modules');
  rmSync(target, { recursive: true, force: true });
  for (const name of readdirSync(source).filter(isPackageEntry)) {
    const members = name.startsWith('@')
      ? readdirSync(join(source, name)).map((member) => join(name, member))
      : [name];
    for (const member of members) {
      mkdirSync(dirname(join(target, member)), { recursive: true });
      symlinkSync(realpathSync(join(source, member)), join(target, member), 'junction');
    }
  }
};

/**
 * A renderer's tailwind.config.js (EE2's, APT's) with its content globs made absolute: Tailwind reads them against the working directory,
 * the repo root here, where they match nothing and every utility class drops out of the CSS.
 * @param {string} renderer
 */
const tailwindConfig = (renderer) => {
  // Tailwind's own loader: the file is CommonJS (inside EE2's "type": "module" package). Its content is a glob list.
  const config = /** @type {{ content: string[] }} */ (
    loadTailwindConfig(join(renderer, 'tailwind.config.js'))
  );
  const base = renderer.replaceAll('\\', '/');
  return { ...config, content: config.content.map((glob) => posix.join(base, glob)) };
};

/**
 * Our panel's sheet (S20 R5, R6, S21 R32): the price panel package's, Tailwind 4, scoped to .ew-ui, handed to EE2's build
 * as `panel.css?raw`; it also scans the PoE2 mount's own .vue files (the quick widget's title row). Its error text
 * already starts with `panel.css:`.
 * @param {string} root
 */
const buildPanelCss = async (root) => {
  const out = await compilePanelCss({
    input: join(root, 'packages', 'price-panel', 'src', 'panel.css'),
    sources: ['poe2-panel', 'poe1-adapter', 'plugin-panel'].map((mount) =>
      join(root, 'apps', 'overlay', 'src', mount, '**', '*.vue').replaceAll('\\', '/'),
    ),
  });
  if (!out.ok) {
    throw new Refusal(out.error);
  }
  return out.css;
};

/** The module files of an esbuild run: named from the working directory, a define's virtual module as `<define:...>`. @param {import('esbuild').Metafile} metafile */
const modulesOf = (metafile) =>
  Object.keys(metafile.inputs)
    .filter((path) => !path.startsWith('<'))
    .map((path) => resolve(path));

/**
 * Our rows under EE2's English items and stats in the patched copy (S6 R14, amended 13.12.2026), before its index
 * files are made: the user's panel reads the same tables as the daemon. Answers the files of ours it read, for the
 * build's record (S16 R47): they are read as text, so no bundler names them.
 * @param {{ readonly root: string, readonly renderer: string }} at
 * @returns {readonly string[]}
 */
export const supplementData = ({ root, renderer }) => {
  const folder = join(renderer, 'public', 'data', 'en');
  const { items, stats } = withSupplement(readEe2Tables(folder), readSupplement(root));
  writeFileSync(join(folder, 'items.ndjson'), items);
  writeFileSync(join(folder, 'stats.ndjson'), stats);
  return Object.values(SUPPLEMENT_FILES);
};

/**
 * EE2's renderer with its own (patched) Vite config, into APT main's static root.
 * @param {string} root
 * @param {string} panelCss
 * @param {string[]} read the module ids of the build so far (S16 R47)
 */
const buildRenderer = async (root, panelCss, read) => {
  const renderer = join(root, '.build', 'vendor', 'ee2', 'renderer');
  linkModules({ root, tree: renderer });
  read.push(...supplementData({ root, renderer }));
  // EE2's npm run make-index-files: the *.index.bin lookups the renderer reads from public/data (gitignored upstream).
  const index = spawnSync(process.execPath, [join('src', 'assets', 'make-index-files.mjs')], {
    cwd: renderer,
    stdio: 'inherit',
    windowsHide: true,
  });
  if (index.error !== undefined || index.status !== 0) {
    throw new Refusal(`EE2's make-index-files failed with exit ${String(index.status)}`);
  }
  try {
    await viteBuild({
      root: renderer,
      configFile: join(renderer, 'vite.config.mts'),
      logLevel: 'warn',
      plugins: [panelCssPlugin(panelCss), inputsPlugin((ids) => read.push(...ids))],
      // EE2's package.json postcss also names autoprefixer, which no manifest here lists: Electron's Chromium needs no prefixes.
      css: {
        postcss: {
          plugins: [tailwindNesting(), tailwindcss(tailwindConfig(renderer))],
        },
      },
      build: {
        outDir: join(root, '.build', 'vendor', 'apt', 'main', 'dist', RENDERER_DIRS.poe2),
        emptyOutDir: true,
      },
    });
  } catch (error) {
    throw new Refusal(
      `the EE2 renderer build failed: ${error instanceof Error ? error.message : String(error)}`,
      {
        cause: error,
      },
    );
  }
};

/**
 * APT's renderer with its own (patched) Vite config and Tailwind 3, into APT main's static root for the PoE1 profile
 * (S24 R1): its vite.config.mts runs the make-index-files step itself (makeIndexFilesPlugin).
 * @param {string} root
 * @param {string} panelCss
 * @param {string[]} read the module ids of the build so far (S16 R47)
 */
export const buildAptRenderer = async (root, panelCss, read) => {
  const renderer = join(root, '.build', 'vendor', 'apt', 'renderer');
  try {
    linkModules({ root, tree: renderer });
    await viteBuild({
      root: renderer,
      configFile: join(renderer, 'vite.config.mts'),
      logLevel: 'warn',
      plugins: [panelCssPlugin(panelCss), inputsPlugin((ids) => read.push(...ids))],
      // APT's package.json postcss also names autoprefixer, which no manifest here lists (as EE2's above).
      css: {
        postcss: {
          plugins: [tailwindNesting(), tailwindcss(tailwindConfig(renderer))],
        },
      },
      build: {
        outDir: join(root, '.build', 'vendor', 'apt', 'main', 'dist', RENDERER_DIRS.poe1),
        emptyOutDir: true,
      },
    });
  } catch (error) {
    if (error instanceof DidNotRun) {
      throw error;
    }
    throw new Refusal(
      `the apt renderer build failed: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  }
};

/** The product's version, the root package.json's (S38 R4), the one the tray names (tray-title.ts). @param {string} root */
const overlayVersion = (root) => {
  const path = join(root, 'package.json');
  /** @type {unknown} */
  const manifest = createRequire(path)(path);
  if (
    typeof manifest !== 'object' ||
    manifest === null ||
    !('version' in manifest) ||
    typeof manifest.version !== 'string'
  ) {
    throw new Refusal('the root package.json has no version');
  }
  return manifest.version;
};

/** Our icons from packages/ui/brand/ into .build/brand/ (brand-icons.mjs). @param {string} root */
const buildIcons = (root) => {
  try {
    writeBrandIcons({
      source: sourceOf(root),
      smallSource: smallSourceOf(root),
      outDir: join(root, '.build', 'brand'),
    });
  } catch (error) {
    throw new Refusal(error instanceof Error ? error.message : String(error), { cause: error });
  }
};

/**
 * AppTray loads dist/icon.ico and OverlayWindow dist/icon.png (STATIC is "."): APT's own build gets them from its
 * renderer's public/ folder. Here they are our brand icons from .build/brand/, also over each renderer's own copies in
 * dist/poe1 and dist/poe2 (the pages' /icon.ico favicon, served from the profile's folder), so no APT or EE2 mark
 * ships. Runs after both renderer builds, which empty their folders.
 * @param {string} root
 */
const copyTrayIcons = (root) => {
  const from = join(root, '.build', 'brand');
  const dist = join(root, '.build', 'vendor', 'apt', 'main', 'dist');
  for (const name of ['icon.ico', 'icon.png']) {
    if (!existsSync(join(from, name))) {
      throw new Refusal(`the tray icon ${join(from, name)} is missing`);
    }
    for (const folder of ['', RENDERER_DIRS.poe1, RENDERER_DIRS.poe2]) {
      cpSync(join(from, name), join(dist, folder, name));
    }
  }
};

/** tray-title.ts falls back to 0.0.0 when the define is lost: a main.js that still names it is refused. @param {string} mainJs */
const checkVersionDefined = (mainJs) => {
  const text = readFileSync(mainJs, 'utf8');
  if (text.includes('EW_OVERLAY_VERSION')) {
    throw new Refusal(
      `${mainJs} still names EW_OVERLAY_VERSION: the version define was not applied`,
    );
  }
  // S16 R33: start-check.mjs reads this revision; a main.js without one would be rebuilt at every start.
  if (embeddedRevision(text) === null) {
    throw new Refusal(
      `${mainJs} names no build revision: the EW_OVERLAY_BUILD define was not applied`,
    );
  }
};

/** Both bundles of our code name the same version and revision. @param {string} root @param {string} revision */
const buildDefines = (root, revision) => ({
  EW_OVERLAY_VERSION: JSON.stringify(overlayVersion(root)),
  // S16 R33: the revision start-check.mjs compares with the checkout, in the daemon's EW_BUILD form.
  EW_OVERLAY_BUILD: JSON.stringify({ revision }),
});

/**
 * The packed program's entry beside main.js (S38 R11): only an installed copy's package.json names it. The main module
 * is loaded by a plain require, so its calls before Electron's `ready` still run in time.
 * @param {string} root
 * @param {{ readonly dist: string, readonly define: Record<string, string> }} out
 * @returns {Promise<readonly string[]>} the module ids it read
 */
const buildBoot = async (root, { dist, define }) => {
  const built = await esbuild.build({
    stdin: {
      contents: "import { boot } from './boot.ts';\nboot(() => { require('./main.js'); });\n",
      resolveDir: join(root, 'apps', 'overlay', 'src', 'main', 'installed'),
      loader: 'js',
    },
    bundle: true,
    platform: 'node',
    external: [...mainExternal(), './main.js'],
    outfile: join(dist, 'boot.js'),
    // Nothing in boot.ts reads the revision; the pack refuses a part of another commit by this line (S38 R2).
    banner: { js: `// build ${define['EW_OVERLAY_BUILD'] ?? ''}` },
    metafile: true,
    logLevel: 'error',
  });
  return modulesOf(built.metafile);
};

/**
 * APT main as its build/script.mjs --prod does, with our main package bundled in through apt/0001-0004. The last step:
 * it leaves the whole build's record (S16 R47) beside main.js.
 * @param {string} root
 * @param {string[]} read the module ids of the build so far
 */
const buildMain = async (root, read) => {
  const { revision, porcelain } = gitState(root);
  const define = buildDefines(root, revision);
  const main = join(root, '.build', 'vendor', 'apt', 'main');
  linkModules({ root, tree: main });
  try {
    copyTrayIcons(root);
    // Shortcuts.create starts the OCR worker from dist/vision.js before main loads the page.
    const vision = await esbuild.build({
      metafile: true,
      entryPoints: [join(main, 'src', 'vision', 'link-worker.ts')],
      bundle: true,
      platform: 'node',
      outfile: join(main, 'dist', 'vision.js'),
      logLevel: 'error',
    });
    const app = await esbuild.build({
      metafile: true,
      entryPoints: [join(main, 'src', 'main.ts')],
      bundle: true,
      platform: 'node',
      external: mainExternal(),
      // No upstream APT update is ever checked, downloaded or installed.
      alias: {
        'electron-updater': fileURLToPath(new URL('electron-updater-stub.mjs', import.meta.url)),
      },
      outfile: join(main, 'dist', 'main.js'),
      define: {
        'process.env.STATIC': '"."',
        'process.env.VITE_DEV_SERVER_URL': 'null',
        ...define,
      },
      logLevel: 'error',
    });
    checkVersionDefined(join(main, 'dist', 'main.js'));
    const boot = await buildBoot(root, { dist: join(main, 'dist'), define });
    writeRecord(join(main, 'dist'), {
      root,
      revision,
      porcelain,
      program: 'apps/overlay/build/build-overlay.mjs',
      packages: ['apps/overlay'],
      read: [...read, ...modulesOf(vision.metafile), ...modulesOf(app.metafile), ...boot],
    });
  } catch (error) {
    if (error instanceof Refusal) {
      throw error;
    }
    throw new Refusal(
      `APT main's build failed: ${error instanceof Error ? error.message : String(error)}`,
      {
        cause: error,
      },
    );
  }
};

// install.js downloads about 100 MB: a slow line gets minutes, a hung one is cut.
const installTimeoutMs = () => 600_000;

/** @param {string} script @returns {Promise<import('./ensure-electron.mjs').InstallRun>} */
const runInstall = async (script) =>
  new Promise((done) => {
    console.log(`build-overlay: the Electron binary is missing, running ${script}`);
    execFile(
      process.execPath,
      [script],
      { cwd: dirname(script), windowsHide: true, timeout: installTimeoutMs() },
      (error, _stdout, stderr) => {
        done(
          error === null
            ? { code: 0 }
            : {
                code: typeof error.code === 'number' ? error.code : null,
                error: `${error.message} ${stderr}`.trim(),
              },
        );
      },
    );
  });

/** @param {string} path */
const readTextIfAny = (path) => (existsSync(path) ? readFileSync(path, 'utf8') : undefined);

/** The overlay's electron package, the one the e2e and a dev run start. @param {string} root */
const buildElectron = async (root) => {
  const overlayRequire = createRequire(join(root, 'apps', 'overlay', 'package.json'));
  let dir;
  try {
    dir = dirname(overlayRequire.resolve('electron'));
  } catch (error) {
    throw new DidNotRun(
      `electron is not installed in apps/overlay. Fix: pnpm install --frozen-lockfile`,
      {
        cause: error,
      },
    );
  }
  const result = await ensureElectron({
    dir,
    exists: existsSync,
    readText: readTextIfAny,
    install: runInstall,
  });
  if (!result.ok) {
    throw new Refusal(`the Electron binary could not be installed: ${result.reason}`);
  }
  return result.exe;
};

/** The branded copies the launcher starts (brand-exes.mjs). @param {string} root @param {string} electronExe */
const brandExes = (root, electronExe) => {
  try {
    return brandInstall({ root, electronExe });
  } catch (error) {
    throw new Refusal(
      `the exe branding failed: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  }
};

/** @param {unknown} error */
export const exitCodeOf = (error) => {
  if (error instanceof Refusal) {
    console.error(`build-overlay: ${error.message}`);
    return 1;
  }
  if (error instanceof DidNotRun) {
    console.error(`build-overlay: did not run: ${error.message}`);
    return 2;
  }
  throw error;
};

const main = async () => {
  try {
    const root = rootArg();
    // The branded exes first: a copy a running app holds fails the build before the vendor trees or main.js change.
    buildIcons(root);
    brandExes(root, await buildElectron(root));
    // From here to buildMain's record the build counts as unfinished (S16 R33).
    dropRecord(join(root, '.build', 'vendor', 'apt', 'main', 'dist'));
    buildVendor(root);
    const panelCss = await buildPanelCss(root);
    /** @type {string[]} */
    const read = [];
    await buildRenderer(root, panelCss, read);
    await buildAptRenderer(root, panelCss, read);
    await buildMain(root, read);
    console.log('build-overlay: .build/vendor/apt/main/dist (main.js, poe1/, poe2/)');
    console.log('build-overlay: start it with pwsh -File scripts/start-overlay.ps1');
    return 0;
  } catch (error) {
    return exitCodeOf(error);
  }
};

// Imported by its test for buildAptRenderer and exitCodeOf: the build runs only as the script.
if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main();
}
