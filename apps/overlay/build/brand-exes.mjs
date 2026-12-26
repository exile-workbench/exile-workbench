// The branded executables the launcher starts (Adapter over resedit): a copy of Electron's dist with its exe renamed and
// rebranded "Exile Workbench", and a copy of the pinned node.exe branded "Exile Workbench daemon". The pnpm store's
// binaries and tools/node/node.exe stay untouched (its sha256 is pinned). Exports brandExe (pure) and brandInstall.
// Each copy carries a stamp of what it was made from (the daemon's records the pin, which install-paths/node-pin.ts
// check at start): an unchanged stamp skips the rewrite, so a build beside a running app passes when nothing changed.
import { Buffer } from 'node:buffer';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  closeSync,
  cpSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, join } from 'node:path';
import process from 'node:process';
import * as ResEdit from 'resedit';

/** Where the build puts the branded copies, from the repo root; install-paths.ts reads the same names. @param {string} root */
const brandedPaths = (root) => ({
  electronDir: join(root, '.build', 'bin', 'electron'),
  electronExe: join(root, '.build', 'bin', 'electron', 'exile-workbench.exe'),
  marker: join(root, '.build', 'bin', 'electron', '.ew-brand.json'),
  daemonExe: join(root, '.build', 'bin', 'exile-workbench-daemon.exe'),
  stamp: join(root, '.build', 'bin', 'exile-workbench-daemon.json'),
  ico: join(root, '.build', 'brand', 'icon.ico'),
  pinnedNode: join(root, 'tools', 'node', 'node.exe'),
  pin: join(root, 'tools', 'node', 'node.sha256'),
  fetchNode: join(root, 'scripts', 'fetch-node.mjs'),
});

// Windows answers these when a running process holds the exe.
const lockCodes = () => ['EBUSY', 'EPERM', 'EACCES'];

/**
 * The exe with its main icon group replaced by the .ico's images and FileDescription and ProductName set in every
 * language of its version resource. Throws when the exe has no icon group or no version resource.
 * @param {{ readonly exe: Buffer, readonly ico: Buffer, readonly name: string }} input
 * @returns {Buffer}
 */
export const brandExe = ({ exe, ico, name }) => {
  // A signed binary loses its signature: any resource edit invalidates it.
  const pe = ResEdit.NtExecutable.from(exe, { ignoreCert: true });
  const res = ResEdit.NtExecutableResource.from(pe);
  const [group] = ResEdit.Resource.IconGroupEntry.fromEntries(res.entries);
  if (group === undefined) {
    throw new Error('the executable has no icon group');
  }
  const icons = ResEdit.Data.IconFile.from(ico).icons.map((icon) => icon.data);
  ResEdit.Resource.IconGroupEntry.replaceIconsForResource(res.entries, group.id, group.lang, icons);
  const [version] = ResEdit.Resource.VersionInfo.fromEntries(res.entries);
  if (version === undefined) {
    throw new Error('the executable has no version resource');
  }
  for (const lang of version.getAllLanguagesForStringValues()) {
    version.setStringValues(lang, { FileDescription: name, ProductName: name });
  }
  version.outputToResourceEntries(res.entries);
  res.outputResource(pe);
  return Buffer.from(pe.generate());
};

/** @param {Uint8Array} bytes */
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

/** True when `path` holds exactly `stamp` as JSON. @param {string} path @param {Record<string, string>} stamp */
const sameStamp = (path, stamp) =>
  existsSync(path) && readFileSync(path, 'utf8') === JSON.stringify(stamp);

/** @param {string} path @param {unknown} error */
const inUse = (path, error) =>
  error instanceof Error && 'code' in error && lockCodes().includes(String(error.code))
    ? new Error(
        `${path} is in use (is Exile Workbench running?). Quit it and re-run build-overlay`,
        {
          cause: error,
        },
      )
    : error;

/** Throws the in-use error when a running process holds `path`. @param {string} path */
const assertFree = (path) => {
  if (!existsSync(path)) {
    return;
  }
  try {
    closeSync(openSync(path, 'r+'));
  } catch (error) {
    throw inUse(path, error);
  }
};

/** S7 R11: the existing pin check, run before anything is branded; returns the pinned hash. @param {ReturnType<typeof brandedPaths>} paths */
const verifyPinnedNode = (paths) => {
  const run = spawnSync(
    process.execPath,
    [paths.fetchNode, '--verify', '--dir', dirname(paths.pinnedNode)],
    { encoding: 'utf8', windowsHide: true, timeout: 60_000 },
  );
  if (run.error !== undefined || run.status !== 0) {
    const detail = run.stderr.trim() === '' ? String(run.error) : run.stderr.trim();
    throw new Error(`fetch-node --verify refused ${paths.pinnedNode}: ${detail}`);
  }
  return readFileSync(paths.pin, 'ascii').trim();
};

/**
 * Electron's dist, its exe branded, built in a temp folder with the marker written last, then swapped in.
 * @param {{ readonly paths: ReturnType<typeof brandedPaths>, readonly electronExe: string, readonly ico: Buffer }} job
 */
const brandElectron = ({ paths, electronExe, ico }) => {
  const dist = dirname(electronExe);
  const exe = readFileSync(electronExe);
  const stamp = {
    version: existsSync(join(dist, 'version')) ? readFileSync(join(dist, 'version'), 'utf8') : '',
    exe: sha256(exe),
    ico: sha256(ico),
  };
  if (existsSync(paths.electronExe) && sameStamp(paths.marker, stamp)) {
    return;
  }
  assertFree(paths.electronExe);
  const temp = `${paths.electronDir}.tmp`;
  const old = `${paths.electronDir}.old`;
  rmSync(temp, { recursive: true, force: true });
  rmSync(old, { recursive: true, force: true });
  cpSync(dist, temp, {
    recursive: true,
    filter: (path) => basename(path) !== basename(electronExe),
  });
  writeFileSync(
    join(temp, basename(paths.electronExe)),
    brandExe({ exe, ico, name: 'Exile Workbench' }),
  );
  writeFileSync(join(temp, basename(paths.marker)), JSON.stringify(stamp));
  try {
    if (existsSync(paths.electronDir)) {
      renameSync(paths.electronDir, old);
    }
  } catch (error) {
    rmSync(temp, { recursive: true, force: true });
    throw inUse(paths.electronDir, error);
  }
  renameSync(temp, paths.electronDir);
  rmSync(old, { recursive: true, force: true });
};

/**
 * The pinned node branded, written beside its target and renamed over it, the stamp (the pin it came from) last.
 * @param {{ readonly paths: ReturnType<typeof brandedPaths>, readonly pinHash: string, readonly ico: Buffer }} job
 */
const brandDaemon = ({ paths, pinHash, ico }) => {
  const stamp = { source: pinHash, ico: sha256(ico) };
  if (existsSync(paths.daemonExe) && sameStamp(paths.stamp, stamp)) {
    return;
  }
  assertFree(paths.daemonExe);
  mkdirSync(dirname(paths.daemonExe), { recursive: true });
  const temp = `${paths.daemonExe}.tmp`;
  writeFileSync(
    temp,
    brandExe({ exe: readFileSync(paths.pinnedNode), ico, name: 'Exile Workbench daemon' }),
  );
  try {
    renameSync(temp, paths.daemonExe);
  } catch (error) {
    rmSync(temp, { force: true });
    throw inUse(paths.daemonExe, error);
  }
  writeFileSync(paths.stamp, JSON.stringify(stamp));
};

/**
 * Verifies the pinned node, then brands the Electron copy and the daemon copy, each only when its stamp changed. Throws
 * naming a missing input, the pin mismatch, or a copy a running app holds; nothing is half-written.
 * @param {{ readonly root: string, readonly electronExe: string }} input electronExe = the installed electron.exe
 */
export const brandInstall = ({ root, electronExe }) => {
  const paths = brandedPaths(root);
  for (const { what, path } of [
    { what: 'the icon (brand-icons.mjs)', path: paths.ico },
    { what: 'the pinned node.exe (node scripts/fetch-node.mjs)', path: paths.pinnedNode },
    { what: "Electron's binary", path: electronExe },
  ]) {
    if (!existsSync(path)) {
      throw new Error(`${what} ${path} is missing`);
    }
  }
  const pinHash = verifyPinnedNode(paths);
  const ico = readFileSync(paths.ico);
  brandElectron({ paths, electronExe, ico });
  brandDaemon({ paths, pinHash, ico });
  return paths;
};
