// Lays a part's repository out in an empty folder from one commit of this tree, never from the working folder. Exports assemble, pinsOf, readPart, withTemp.
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { git, run } from '../gate.mjs';
import { partFolder, partList, pathspecs } from './list.mjs';
import { settled } from './settled.mjs';

/** @typedef {import('./list.mjs').PartList} PartList */
/** `at` is a commit. @typedef {{ readonly root: string, readonly part: string, readonly at: string }} Source */

/** Runs `job` in a new temp folder and removes it whatever happens. @template T @param {(dir: string) => Promise<T>} job @returns {Promise<T>} */
export const withTemp = async (job) => {
  const dir = mkdtempSync(join(tmpdir(), 'ew-part-'));
  try {
    return await job(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  }
};

/** The part's list as the commit holds it. @param {Source} source */
export const readPart = async ({ root, part, at }) => {
  const file = `${partFolder(part)}.json`;
  return partList(await git(root, ['show', `${at}:${file}`]), part);
};

/**
 * One `git archive` unpacked into `out`: the committed bytes. Under `text=auto` git writes this machine's line ends unless told.
 * @param {readonly string[]} from git's own arguments that name the repository @param {readonly string[]} what @param {{ readonly work: string, readonly out: string, readonly tar: string }} to `tar` is a name of its own in `work`
 */
const unpack = async (from, what, { work, out, tar: name }) => {
  const args = [
    ...['-c', 'core.autocrlf=false', '-c', 'core.eol=lf'],
    ...['archive', '--format=tar', '-o', join(work, name)],
  ];
  await git(work, [...from, ...args, ...what]);
  // Relative names: a tar other than Windows' own reads `C:` as another machine.
  const tar = await run('tar', ['-xf', name, '-C', out], work);
  if (tar.error !== undefined || tar.code !== 0) {
    throw new Error(`tar failed: ${tar.error ?? tar.stderr.trim()}`);
  }
};

/** The commit a submodule is pinned at, and the address its clones fetch it from. @param {Source} source @param {string} path */
const pinOf = async ({ root, at }, path) => {
  const pin = /^160000 commit ([0-9a-f]+)\t/u.exec(await git(root, ['ls-tree', at, path]))?.[1];
  if (pin === undefined) {
    throw new Error(`${path} is no submodule at ${at}`);
  }
  const url = await git(root, ['config', '--blob', `${at}:.gitmodules`, `submodule.${path}.url`]);
  return { path, pin, url: url.trim() };
};

/** Every submodule commit the part stands on. @param {Source} source @param {PartList} list */
export const pinsOf = async (source, { vendorFiles, submodules }) =>
  Promise.all(
    [...Object.keys(vendorFiles), ...submodules].map(async (path) => pinOf(source, path)),
  );

/** The repositories of this checkout that may hold submodules: its own and the one it is a worktree of. @param {string} root */
const homesOf = async (root) => {
  const which = ['--absolute-git-dir', '--git-common-dir'];
  const said = await git(root, ['rev-parse', '--path-format=absolute', ...which]);
  return said.split(/\r?\n/u).filter((line) => line !== '');
};

/** The repository on this disk that holds a submodule's commit. @param {readonly string[]} homes @param {{ readonly path: string, readonly pin: string }} of */
const moduleDir = async (homes, { path, pin }) => {
  for (const home of homes) {
    const dir = join(home, 'modules', path);
    const has = existsSync(dir)
      ? await run('git', [`--git-dir=${dir}`, 'cat-file', '-e', `${pin}^{commit}`], home)
      : undefined;
    if (has?.code === 0) {
      return dir;
    }
  }
  throw new Error(
    `${path} is not on this disk at ${pin}. Fix: git submodule update --init ${path}`,
  );
};

/** @param {import('./public.mjs').Pin} pin */
const moduleRow = ({ path, url }) => {
  // A backslash starts an escape in git's config.
  const address = url.replaceAll('\\', String.raw`\\`);
  return `[submodule "${path}"]\n\tpath = ${path}\n\turl = ${address}\n`;
};

/** The named files of a submodule, or the whole of it as a repository of its own. @param {import('./public.mjs').Pin} pin @param {{ readonly dir: string, readonly files: readonly string[] | undefined }} from @param {{ readonly work: string, readonly out: string, readonly tar: string }} to */
const place = async ({ path, pin }, { dir, files }, to) => {
  if (files !== undefined) {
    const what = [`--prefix=${path}/`, pin, '--', ...files.map((file) => `:(literal)${file}`)];
    await unpack([`--git-dir=${dir}`], what, to);
    return;
  }
  const here = join(to.out, path);
  mkdirSync(dirname(here), { recursive: true });
  await git(to.work, ['clone', '-q', '--shared', '--no-checkout', dir, here]);
  await git(here, ['checkout', '-q', '--detach', pin]);
};

/** Fills the folder `out` with the part as `at` holds it. A path of the list that is not there throws. @param {Source} source @param {PartList} list @param {{ readonly work: string, readonly out: string }} to */
export const assemble = async (source, list, to) => {
  const { root, part, at } = source;
  const own = `${at}:${partFolder(part)}`;
  const [has, homes, pins] = await Promise.all([
    run('git', ['-C', root, 'cat-file', '-e', own], root),
    homesOf(root),
    pinsOf(source, list),
  ]);
  if (has.code !== 0) {
    throw new Error(`${partFolder(part)}/ is not in ${at}: the part has no root files yet`);
  }
  const taken = [at, '--', ...pathspecs(list)];
  await settled([
    // No path at all would be git's word for the whole tree.
    ...(list.take.length > 0 ? [unpack(['-C', root], taken, { ...to, tar: 'taken.tar' })] : []),
    ...pins.map(async (pin, nth) => {
      const dir = await moduleDir(homes, pin);
      const files = list.vendorFiles[pin.path];
      await place(pin, { dir, files }, { ...to, tar: `pin-${String(nth)}.tar` });
    }),
  ]);
  const kept = pins.filter(({ path }) => list.submodules.includes(path));
  if (kept.length > 0) {
    writeFileSync(join(to.out, '.gitmodules'), kept.map(moduleRow).join(''));
  }

  // Last: the part's own root files win.
  await unpack(['-C', root], [own], { ...to, tar: 'own.tar' });
  if (list.build && !existsSync(join(to.out, 'package.json'))) {
    throw new Error(
      `${partFolder(part)}/package.json is not in ${at}: nothing can build the part yet`,
    );
  }
};
