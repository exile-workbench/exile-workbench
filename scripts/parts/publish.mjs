// Publishes one part of this tree to its own repository, one way: the committed files of parts/<part>.json with parts/<part>/ laid over them, checked in a temp folder as the part's CI does, then one commit that names its source. Exports MAKERS, publish, refuseSubject, sourcesOf.
// Usage: node scripts/parts/publish.mjs <part> --from <commit> --subject <line> (--push | --to <folder or bare repository on this disk>).
// The subject stands beside every file of the repository: the first one names the part and its version, a later one its change.
// --push sends it to the address its list names, and only from a commit on main of the public repository, with submodules anyone can fetch. A folder takes the commit at once, marked as a rehearsal when its source is not public. A bare repository gets nothing.
// Exit 0 published, rehearsed or nothing new; 1 refused or red; 2 did not run.
import console from 'node:console';
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath, URL } from 'node:url';
import { parseArgs } from 'node:util';
import { git, messageOf, print, run } from '../gate.mjs';
import { giveWay } from '../lib/processors.mjs';
import { parseRecord } from '../pack/json.mjs';
import { assemble, pinsOf, readPart, withTemp } from './assemble.mjs';
import { checksOf, CI, realPnpm, runChecks } from './checks.mjs';
import { partFolder, pathspecs, Refused } from './list.mjs';
import { refuseUnfetchable, whyNotPublic } from './public.mjs';
import { BRANCH, deliver, messageFor, takeHistory, targetOf } from './target.mjs';

/** @typedef {import('./checks.mjs').Ports} Ports */
/** `to` undefined is --push. @typedef {{ readonly root: string, readonly part: string, readonly from: string, readonly to: string | undefined, readonly subject: string }} Job */
/** @typedef {import('./assemble.mjs').Source} Source */
/** @typedef {import('./list.mjs').PartList} PartList */

/** GitHub cuts a longer one. */
const MAX_SUBJECT = 72;

/** @param {string} subject @public */
export const refuseSubject = (subject) => {
  if (subject.trim() === '' || /[\r\n]/u.test(subject) || subject.length > MAX_SUBJECT) {
    throw new Error(`--subject is one line of 1 to ${String(MAX_SUBJECT)} characters`);
  }
};

/** The paths of this tree a part is made of. @param {string} part @param {PartList} list @public */
export const sourcesOf = (part, list) => [
  ...pathspecs(list),
  ...[partFolder(part), `${partFolder(part)}.json`],
  ...[...Object.keys(list.vendorFiles), ...list.submodules],
];

/** What shapes the files of every part and is none of them: git archive reads the attributes, the two scripts choose and lay out. @public */
export const MAKERS = Object.freeze([
  '.gitmodules',
  ':(glob)**/.gitattributes',
  'scripts/parts/assemble.mjs',
  'scripts/parts/list.mjs',
]);

/** The subjects of the commits that touched the part since it was published. @param {Source} source @param {PartList} list @param {string | undefined} last */
const subjectsSince = async ({ root, part, at: commit }, list, last) => {
  if (last === undefined) {
    return [];
  }
  const known = await run('git', ['-C', root, 'merge-base', '--is-ancestor', last, commit], root);
  if (known.code !== 0) {
    throw new Refused(
      `the target was published from ${last.slice(0, 12)}, which is no ancestor of ${commit.slice(0, 12)}. Fix: publish a later commit`,
    );
  }
  const range = ['log', '--no-merges', '--format=%s', `${last}..${commit}`];
  return (await git(root, [...range, '--', ...sourcesOf(part, list)]))
    .split('\n')
    .filter((line) => line !== '');
};

/** A version in the subject is the one the part shows when it is built. @param {string} subject @param {string} stage */
const refuseOtherVersion = (subject, stage) => {
  const named = /\b\d+\.\d+\.\d+\b/u.exec(subject)?.[0];
  const { version } = parseRecord(readFileSync(join(stage, 'package.json'), 'utf8'));
  if (named !== undefined && named !== version) {
    throw new Error(`--subject names ${named}, the part is ${String(version)}`);
  }
};

/** A clone that builds stays clean. @param {string} stage */
const refuseLeftovers = async (stage) => {
  const [changed, left] = await Promise.all([
    git(stage, ['diff', '--name-only']),
    git(stage, ['ls-files', '--others', '--exclude-standard']),
  ]);
  if (changed !== '' || left !== '') {
    throw new Refused(
      `the build changed files a clone holds:\n${changed}${left}Fix: name them in the .gitignore of the part`,
    );
  }
};

/** Who commits in the source tree, as git's own arguments. @param {string} root */
const authorOf = async (root) => {
  const said = await git(root, ['config', '--get-regexp', String.raw`^user\.(name|email)$`]);
  return said
    .split(/\r?\n/u)
    .filter((line) => line !== '')
    .flatMap((line) => ['-c', line.replace(' ', '=')]);
};

/** Why the source is not public; not being able to ask is a reason too, unless it is to be sent. @param {{ readonly root: string, readonly commit: string }} source @param {boolean} push @param {string} work */
const rehearsalReason = async (source, push, work) => {
  try {
    return await whyNotPublic(source, work);
  } catch (error) {
    if (push) {
      throw error;
    }
    return messageOf(error);
  }
};

/** What the target holds, in a new repository `out`, and what came since. @param {Source} source @param {PartList} list @param {{ readonly out: string, readonly target: import('./target.mjs').Target }} to */
const historyOf = async (source, list, { out, target }) => {
  await git(source.root, ['init', '-q', '-b', BRANCH, out]);
  const last = await takeHistory(out, target, source.part);
  return { last, subjects: await subjectsSince(source, list, last?.source) };
};

/** Nothing leaves this disk that a stranger could not build. @param {Source} source @param {PartList} list @param {{ readonly work: string, readonly rehearsal: string | undefined }} known */
const refuseUnsendable = async (source, list, { work, rehearsal }) => {
  if (rehearsal !== undefined) {
    throw new Refused(`${rehearsal}. Fix: push it there first`);
  }
  await refuseUnfetchable(await pinsOf(source, list), work);
};

/** @param {Job} job @param {Ports} ports @returns {Promise<void>} */
export const publish = async (job, ports) => {
  const { root, part, from, to, subject } = job;
  const { say } = ports;
  refuseSubject(subject);
  const commit = (await git(root, ['rev-parse', '--verify', `${from}^{commit}`])).trim();
  const source = { root, part, at: commit };
  const list = await readPart(source);
  const push = to === undefined;
  /** @type {import('./target.mjs').Target} */
  const target = push ? { kind: 'remote', at: list.repository } : await targetOf(to);
  await withTemp(async (work) => {
    const out = join(work, 'part');
    // The target first: a refusal costs no copy and no build.
    const [history, why] = await Promise.allSettled([
      historyOf(source, list, { out, target }),
      rehearsalReason({ root, commit }, push, work),
    ]);
    if (history.status === 'rejected') {
      throw history.reason;
    }
    if (why.status === 'rejected') {
      throw why.reason;
    }
    const { last, subjects } = history.value;
    const rehearsal = why.value;
    if (push) {
      await refuseUnsendable(source, list, { work, rehearsal });
    }
    await assemble(source, list, { work, out });
    if (list.build) {
      refuseOtherVersion(subject, out);
    }
    // Before the install, so that the commit is what the lists give and nothing a tool wrote.
    const bytes = ['-c', 'core.autocrlf=false', '-c', 'advice.addEmbeddedRepo=false'];
    await git(out, [...bytes, 'add', '-A', '-f']);
    const tree = (await git(out, ['write-tree'])).trim();
    if (last?.tree === tree) {
      say(`publish: nothing new, ${target.at} already holds ${part} as of this commit`);
      return;
    }
    if (list.build) {
      await runChecks(out, checksOf(readFileSync(join(out, CI), 'utf8')), ports);
      await refuseLeftovers(out);
    }
    if (target.kind === 'remote' && !push) {
      say(`publish: rehearsed ${part}, nothing sent`);
      return;
    }
    const message = join(work, 'message.txt');
    writeFileSync(message, messageFor({ part, subject, rehearsal, commit, tree, subjects }));
    await git(out, [...(await authorOf(root)), 'commit', '-q', '-F', message]);
    const made = (await git(out, ['rev-parse', '--short=12', 'HEAD'])).trim();
    await deliver(out, target);
    say(
      rehearsal === undefined
        ? `publish: ${part} is ${made} in ${target.at}`
        : `publish: rehearsed ${part}: ${made} in ${target.at} is not to be pushed, ${rehearsal}`,
    );
  });
};

const main = async () => {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      from: { type: 'string' },
      to: { type: 'string' },
      subject: { type: 'string' },
      push: { type: 'boolean', default: false },
    },
  });
  const [part, ...rest] = positionals;
  const { from, to, subject, push } = values;
  const isWhole = rest.length === 0 && push === (to === undefined);
  if (part === undefined || from === undefined || subject === undefined || !isWhole) {
    throw new Error(
      'usage: publish.mjs <part> --from <commit> --subject <line> (--push | --to <folder or bare repository>)',
    );
  }
  giveWay();
  const root = fileURLToPath(new URL('../../', import.meta.url));
  await publish({ root, part, from, to, subject }, { pnpm: realPnpm, say: print });
};

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    await main();
  } catch (error) {
    const isNo = error instanceof Refused;
    console.error(`publish: ${isNo ? 'REFUSED' : 'DID NOT RUN'}: ${messageOf(error)}`);
    process.exitCode = isNo ? 1 : 2;
  }
}
