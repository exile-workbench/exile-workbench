// What the installer ships and where (S38 Layout, R3-R5, R10): the pack id and its rule, the file groups as data, and the staging. Exports PACK_ID, PACK_TITLE, MAIN_EXE, USER_MODEL_ID, KEPT_FOLDERS, packIdProblem, groups, topLevelAllowed, byCodeUnit, filesUnder, copyGroup, writeJson, stage.
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { RECORD_NAME } from '../build-inputs.mjs';
import { INSTALL_MARKER } from '../../packages/contracts/src/daemon-place.ts';

export const PACK_ID = 'ExileWB';
export const PACK_TITLE = 'Exile Workbench';
export const MAIN_EXE = 'exile-workbench.exe';
/** The id Velopack writes into the shortcuts; boot.ts sets the same one, read from the marker. */
export const USER_MODEL_ID = `velopack.${PACK_ID}`;

/** Every folder the program keeps data in, by name (X11, S6 R12); layout.test.ts holds them against the code's own. */
export const KEPT_FOLDERS = Object.freeze(['ExileWorkbench', 'ExileWorkbench-overlay']);

/**
 * R3: Velopack installs into %LOCALAPPDATA%\<id> and deletes that whole folder at an uninstall and at a reinstall, so the
 * id may never be, hold or sit in the name of a folder with data. Null = a safe id.
 * @param {string} id
 * @returns {string | null}
 */
export const packIdProblem = (id) => {
  const own = id.toLowerCase();
  const hit = KEPT_FOLDERS.find((name) => {
    const other = name.toLowerCase();
    return other.includes(own) || own.includes(other);
  });
  return hit === undefined
    ? null
    : `the pack id "${id}" collides with the data folder "${hit}": an uninstall deletes %LOCALAPPDATA%\\${id} whole`;
};

/**
 * One source folder or file and its place in the package. `keep` takes the path under `from`, forward slashes.
 * @typedef {{ readonly group: string, readonly from: string, readonly to: string, readonly keep?: (path: string) => boolean }} Group
 */

const BUILD_ONLY = /(?:\.map|\.d\.[cm]?ts)$/u;
/** A build's record of what it read (S16 R47) is the checkout's own, like a source map. @param {string} path */
const shipped = (path) => !BUILD_ONLY.test(path) && path !== RECORD_NAME;

/** A native package's prebuilt binary for another platform. @param {string} path */
const otherPlatform = (path) =>
  path.includes('/prebuilds/') && !/\/prebuilds\/win32-x64(?:\.node$|\/)/u.test(path);

/** The three addons main.js leaves outside its bundle, and what each loads by name. */
const APP_ADDONS = Object.freeze([
  Object.freeze({ name: 'uiohook-napi', via: null }),
  Object.freeze({ name: 'electron-overlay-window', via: null }),
  // Its own copy: the daemon's holds only the ES module half, which main.js (CommonJS) cannot require.
  Object.freeze({ name: 'koffi', via: null }),
  Object.freeze({ name: '@koromix/koffi-win32-x64', via: 'koffi' }),
  Object.freeze({ name: 'node-gyp-build', via: 'uiohook-napi' }),
  Object.freeze({ name: 'throttle-debounce', via: 'electron-overlay-window' }),
]);
const ADDON_ENTRY =
  /^(?:package\.json|LICENSE(?:\.md)?|[\w-]+\.js|(?:cjs|dist)\/.*|prebuilds\/win32-x64\/.*)$/u;
/** koffi's CommonJS loader, its licence and its binary, the last in the platform package. */
const KOFFI_ENTRY =
  /^(?:LICENSE\.txt|(?:src\/koffi\/)?index\.cjs|src\/koffi\/src\/static\.cjs|win32_x64\/koffi\.node)$/u;

/** pnpm keeps a package's dependencies beside its real folder. @param {string} root @param {{ readonly name: string, readonly via: string | null }} addon */
const addonDir = (root, { name, via }) => {
  const own = join(root, 'apps', 'overlay', 'node_modules');
  return via === null ? join(own, name) : join(realpathSync(join(own, via)), '..', name);
};

/**
 * The layout as data: everything but the generated files (the two manifests, licenses\).
 * @param {string} root the checkout
 * @returns {readonly Group[]}
 */
export const groups = (root) => [
  {
    group: 'Electron',
    from: join(root, '.build', 'bin', 'electron'),
    to: '',
    // The brand stamp is the build's own; the default app runs only when resources\app is absent.
    keep: (path) => path !== '.ew-brand.json' && path !== 'resources/default_app.asar',
  },
  {
    group: 'overlay',
    from: join(root, '.build', 'vendor', 'apt', 'main', 'dist'),
    to: 'resources/app/dist',
    keep: shipped,
  },
  ...APP_ADDONS.map((addon) => ({
    group: 'overlay addons',
    from: addonDir(root, addon),
    to: `resources/app/node_modules/${addon.name}`,
    keep: (/** @type {string} */ path) =>
      (ADDON_ENTRY.test(path) || KOFFI_ENTRY.test(path)) && shipped(path),
  })),
  {
    group: 'daemon',
    from: join(root, 'apps', 'daemon', 'dist'),
    to: 'daemon',
    keep: (path) => shipped(path) && !otherPlatform(path),
  },
  {
    group: 'node',
    from: join(root, '.build', 'bin', 'exile-workbench-daemon.exe'),
    to: 'bin/exile-workbench-daemon.exe',
  },
  {
    group: 'node',
    from: join(root, '.build', 'bin', 'exile-workbench-daemon.json'),
    to: 'bin/exile-workbench-daemon.json',
  },
  { group: 'node', from: join(root, 'tools', 'node', 'node.sha256'), to: 'bin/node.sha256' },
  { group: 'icon', from: join(root, '.build', 'brand', 'icon.ico'), to: 'icon.ico' },
];

const TOP_LEVEL = Object.freeze([
  MAIN_EXE,
  INSTALL_MARKER,
  'LICENSE',
  'LICENSES.chromium.html',
  'bin',
  'daemon',
  'icon.ico',
  'licenses',
  'locales',
  'resources',
  'version',
  'vk_swiftshader_icd.json',
  // Velopack's own file beside the program.
  'sq.version',
]);
const ELECTRON_FILE = /^\w+\.(?:dll|pak|bin|dat)$|^vulkan-1\.dll$/u;

/** R5: whether the package may hold `file` (a path from its root) by its first name. @param {string} file */
export const topLevelAllowed = (file) => {
  const [top = '', ...rest] = file.split('/');
  return TOP_LEVEL.includes(top) || (rest.length === 0 && ELECTRON_FILE.test(top));
};

/** The same order on every machine and locale. @param {string} a @param {string} b */
export const byCodeUnit = (a, b) => (a < b ? -1 : Number(a > b));

/** Every file under `dir`, paths from it with forward slashes, in code-unit order. @param {string} dir @returns {string[]} */
export const filesUnder = (dir) =>
  readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => relative(dir, join(entry.parentPath, entry.name)).replaceAll('\\', '/'))
    .sort(byCodeUnit);

/** @param {Group} group @param {string} out @public */
export const copyGroup = ({ group, from, to, keep = () => true }, out) => {
  if (!existsSync(from)) {
    throw new Error(`${group}: ${from} is missing, was it built?`);
  }
  const real = realpathSync(from);
  const files = statSync(real).isFile() ? [''] : filesUnder(real).filter(keep);
  if (files.length === 0) {
    throw new Error(`${group}: ${from} gave no file`);
  }
  for (const file of files) {
    const target = join(out, to, file);
    mkdirSync(dirname(target), { recursive: true });
    copyFileSync(join(real, file), target);
  }
};

/** @param {string} path @param {unknown} value @public */
export const writeJson = (path, value) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
};

/**
 * Stages the package into `out`, emptied first. `packId` is Velopack's: the user's own copy (S38 R20) has none, and
 * Windows knows it by the name it had when it ran from the checkout.
 * @param {{ readonly root: string, readonly out: string, readonly version: string, readonly revision: string, readonly packId?: string }} job
 * @param {readonly Group[]} [from]
 */
export const stage = ({ root, out, version, revision, packId }, from = groups(root)) => {
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  for (const group of from) {
    copyGroup(group, out);
  }
  // Electron reads `main` from here: boot.js first (R11), with the app's own name and the one version (R4).
  writeJson(join(out, 'resources', 'app', 'package.json'), {
    name: 'exile-workbench',
    productName: PACK_TITLE,
    version,
    main: 'dist/boot.js',
  });
  writeJson(join(out, INSTALL_MARKER), { packId, version, revision });
};
