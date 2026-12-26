// What someone with no account can fetch: the source commit on main of this tree's public repository, and the submodule commits a part stands on. Exports whyNotPublic, refuseUnfetchable.
import { join } from 'node:path';
import { git, run, tailOf } from '../gate.mjs';
import { isRecord, parseRecord } from '../pack/json.mjs';
import { Refused } from './list.mjs';

/** A submodule at the commit this tree pins. @typedef {{ readonly path: string, readonly url: string, readonly pin: string }} Pin */

const TIP = 'refs/heads/public';

/** Fetches with no sign-in of this machine: a private repository must not pass for a public one. @param {string} dir a new folder @param {readonly string[]} what */
const fetchAsStranger = async (dir, what) => {
  await git('.', ['init', '-q', '--bare', dir]);
  const args = ['-c', 'credential.helper=', '-c', 'core.askPass='];
  const fetch = ['fetch', '-q', '--no-tags', '--filter=tree:0'];
  return run('git', ['-C', dir, ...args, ...fetch, ...what], dir);
};

/** Why `commit` is not public, undefined when it is. @param {{ readonly root: string, readonly commit: string }} source @param {string} work a temp folder */
export const whyNotPublic = async ({ root, commit }, work) => {
  const { repository } = parseRecord(await git(root, ['show', `${commit}:package.json`]));
  const url = isRecord(repository) ? String(repository['url']).replace(/^git\+/u, '') : '';
  const dir = join(work, 'public.git');
  const r = await fetchAsStranger(dir, [url, `refs/heads/main:${TIP}`]);
  if (r.error !== undefined || r.code !== 0) {
    throw new Error(`main of ${url} cannot be read: ${tailOf(r).join('\n').trim()}`);
  }
  const known = await run('git', ['-C', dir, 'merge-base', '--is-ancestor', commit, TIP], dir);
  return known.code === 0 ? undefined : `${commit.slice(0, 12)} is not on main of ${url}`;
};

/** @param {readonly Pin[]} pins @param {string} work a temp folder */
export const refuseUnfetchable = async (pins, work) => {
  const answers = await Promise.all(
    pins.map(async ({ path, url, pin }, at) => {
      const r = await fetchAsStranger(join(work, `pin-${String(at)}.git`), [
        ...['--depth', '1', url, pin],
      ]);
      if (r.error !== undefined) {
        throw new Error(`${path}: git did not answer: ${r.error}`);
      }
      return r.code === 0
        ? []
        : [`${path} at ${pin.slice(0, 12)} cannot be fetched from ${url}: ${r.stderr.trim()}`];
    }),
  );
  const lost = answers.flat();
  if (lost.length > 0) {
    throw new Refused(`${lost.join('\n')}\nFix: push the commit there first`);
  }
};
