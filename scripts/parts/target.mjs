// The repository a part is published to: what it holds, whether every commit of it is this tool's, and how a new one gets there. Exports BRANCH, SOURCE, TREE, targetOf, takeHistory, messageFor, deliver.
import { existsSync, mkdirSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { git, run } from '../gate.mjs';
import { Refused } from './list.mjs';

export const BRANCH = 'main';
const ON_BRANCH = /^## (?:No commits yet on )?main(?:\.\.\.|$)/u;
const URL_LIKE = /^(?:[a-z][a-z+]+:\/\/|[\w.-]+@[\w.-]+:)/iu;
const MAX_SUBJECTS = 100;
const FIELD = '\u001F';
const PART = 'Published-Part';
/** The trailer that names the commit of this tree. @public */
export const SOURCE = 'Source-Commit';
/** The trailer that names the files as they were published: a commit amended by hand has others. @public */
export const TREE = 'Published-Tree';
const REHEARSAL = 'Rehearsal: ';

/** `folder` takes the commit at once, `remote` (a bare repository or an address) only with --push. @typedef {{ readonly kind: 'folder' | 'remote', readonly at: string }} Target */
/** The newest published commit. @typedef {{ readonly commit: string, readonly tree: string, readonly source: string }} Published */

/** @param {string} dir @param {readonly string[]} args */
const asked = async (dir, args) => {
  const r = await run('git', ['-C', dir, ...args], dir);
  return r.code === 0 ? r.stdout.trim() : undefined;
};

/** A folder with someone's files in it is refused: it is read here and written by git alone. @param {string} to @returns {Promise<Target>} */
export const targetOf = async (to) => {
  if (URL_LIKE.test(to)) {
    throw new Error(
      `--to is a folder or a repository on this disk. With --push the part goes to the address its list names`,
    );
  }
  const at = resolve(to);
  if (!existsSync(at) || readdirSync(at).length === 0) {
    return { kind: 'folder', at };
  }
  if ((await asked(at, ['rev-parse', '--is-bare-repository'])) === 'true') {
    return { kind: 'remote', at };
  }
  // Empty only at the top of a repository: a folder inside another one answers its path there.
  if ((await asked(at, ['rev-parse', '--show-prefix'])) !== '') {
    throw new Refused(`${at} holds files and is no repository. Fix: name an empty folder`);
  }
  const [branch = '', ...dirty] = (await git(at, ['status', '--porcelain', '--branch']))
    .trimEnd()
    .split('\n');
  if (!ON_BRANCH.test(branch)) {
    throw new Refused(`${at} is not on ${BRANCH}. Fix: git switch ${BRANCH} there`);
  }
  if (dirty.length > 0) {
    throw new Refused(`${at} has changes nobody committed:\n${dirty.join('\n')}`);
  }
  return { kind: 'folder', at };
};

const LOG = Object.freeze([
  ...['%H', '%T', '%s'],
  ...[TREE, SOURCE, PART].map((key) => `%(trailers:key=${key},valueonly)`),
]);

/**
 * Fetches the target's history into `stage` and puts its branch there. Refused when a commit is not this tool's: it names no
 * source, or its files are not those that were published.
 * @param {string} stage @param {Target} target @param {string} part @returns {Promise<Published | undefined>}
 */
export const takeHistory = async (stage, { at }, part) => {
  if (!URL_LIKE.test(at) && (!existsSync(at) || readdirSync(at).length === 0)) {
    return undefined;
  }
  const heads = await git(stage, ['ls-remote', '--heads', at]);
  if (heads.trim() === '') {
    return undefined;
  }
  if (!heads.split('\n').some((line) => line.endsWith(`\trefs/heads/${BRANCH}`))) {
    throw new Refused(`${at} has branches and no ${BRANCH}: this tool did not make it`);
  }
  const held = `refs/heads/${BRANCH}`;
  await git(stage, ['fetch', '-q', '--no-tags', '--update-head-ok', at, `${held}:${held}`]);
  const log = await git(stage, ['log', '-z', `--format=${LOG.join(FIELD)}`, held]);
  const commits = log
    .split('\0')
    .filter((entry) => entry !== '')
    .map((entry) => entry.split(FIELD).map((field) => field.trim()));
  if (commits.some(([, , subject = '']) => subject.startsWith(REHEARSAL))) {
    throw new Refused(`${at} holds a rehearsal. Fix: remove it or name an empty folder`);
  }
  const foreign = commits.filter(
    ([, tree, , published, source, name]) =>
      published !== tree || source === '' || source === undefined || name !== part,
  );
  if (foreign.length > 0) {
    const named = foreign.map(([commit]) => commit?.slice(0, 12)).slice(0, 5);
    throw new Refused(
      `${at} has ${String(foreign.length)} commit(s) this tool did not make for ${part}: ${named.join(', ')}. Fix: bring the change into this tree (CONTRIBUTING.md), then take them out of there`,
    );
  }
  const [commit, tree, , , source] = commits[0] ?? [];
  if (commit === undefined || tree === undefined || source === undefined) {
    throw new Error(`${at}: git log answered nothing`);
  }
  return { commit, tree, source };
};

/** `rehearsal` is why the source is not public: the message then says so and names no source, and no later run takes it. @param {{ readonly part: string, readonly subject: string, readonly rehearsal: string | undefined, readonly commit: string, readonly tree: string, readonly subjects: readonly string[] }} what */
export const messageFor = ({ part, subject, rehearsal, commit, tree, subjects }) => {
  if (rehearsal !== undefined) {
    return `${REHEARSAL}${subject}\n\nThis commit is not to be pushed: ${rehearsal}\n`;
  }
  const more = subjects.length - MAX_SUBJECTS;
  return [
    subject,
    '',
    ...subjects.slice(0, MAX_SUBJECTS).map((line) => `- ${line}`),
    ...(more > 0 ? [`- and ${String(more)} more`] : []),
    ...(subjects.length > 0 ? [''] : []),
    `${PART}: ${part}`,
    `${SOURCE}: ${commit}`,
    `${TREE}: ${tree}`,
    '',
  ].join('\n');
};

/** Moves the target to the stage's commit, forward only. @param {string} stage @param {Target} target */
export const deliver = async (stage, { kind, at }) => {
  if (kind === 'remote') {
    await git(stage, ['push', '-q', at, `refs/heads/${BRANCH}:refs/heads/${BRANCH}`]);
    return;
  }
  if (!existsSync(at) || readdirSync(at).length === 0) {
    mkdirSync(at, { recursive: true });
    await git(at, ['init', '-q', '-b', BRANCH]);
  }
  await git(at, ['fetch', '-q', '--no-tags', stage, `refs/heads/${BRANCH}`]);
  await git(at, ['merge', '-q', '--ff-only', 'FETCH_HEAD']);
};
