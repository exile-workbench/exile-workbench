// The one door of the whole checks (ADR-0008): by hand they run once, before the install, and a clean commit they
// passed on is not run again. Exports isOnLaptop, beforeInstall.
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { REAL_DISK } from '../cargo-legs.mjs';
import { keepGreen, readGreen } from './full-record.mjs';
import { vendorsMissing } from './near.mjs';

/** What a check ended with. `isWhole`: false when it left a leg out that it owes, so its green proves less. @typedef {{ readonly code: number, readonly isWhole: boolean }} End */
/**
 * `who`: the check as its verdict line names it. `command`: all that decides what it runs. `isAsked`: --before-install,
 * `isAgain`: --again. `isSent`: the bare words came from the scheduled run, not from a hand.
 * @typedef {{ readonly who: string, readonly command: () => Promise<string>, readonly root: string, readonly isAsked: boolean, readonly isAgain: boolean, readonly isSent?: boolean, readonly node: string, readonly now: () => number, readonly git: (root: string, args: readonly string[]) => Promise<string>, readonly print: (line: string) => void }} Call
 */

/** A run on another machine sets it for every command, to a path with cargo's own placeholder in it; nothing on this PC does. */
const FAR_ENV = 'CARGO_BUILD_BUILD_DIR';
const FAR_MARK = '{workspace-path-hash}';

/** @param {Readonly<Record<string, string | undefined>>} env */
export const isOnLaptop = (env) => env[FAR_ENV]?.includes(FAR_MARK) === true;

/**
 * What a green run stands for: the commit, the command, node, the installed packages, whether private/ is here (tests
 * skip without it) and the submodules that are not: a checked out one at another commit is a dirty tree. Undefined over a dirty tree, which no commit names, and where git does not answer.
 * @param {Call} call @returns {Promise<string | undefined>}
 */
const keyOf = async ({ root, command, node, git }) => {
  try {
    const status = ['status', '--porcelain', '--ignore-submodules=none'];
    if ((await git(root, status)).trim() !== '') {
      return undefined;
    }
    const commit = (await git(root, ['rev-parse', 'HEAD'])).trim();
    const installed = REAL_DISK.read(join(root, 'node_modules', '.pnpm', 'lock.yaml')) ?? '';
    const lock = createHash('sha256').update(installed).digest('hex');
    const isPrivate = REAL_DISK.exists(join(root, 'private'));
    return JSON.stringify([
      commit,
      await command(),
      node,
      lock,
      isPrivate,
      ...vendorsMissing(root),
    ]);
  } catch {
    // The check itself says what is wrong with the tree.
    return undefined;
  }
};

/**
 * Runs `go` when it may run now and has not passed on this very tree yet.
 * @param {Call} call @param {() => Promise<End>} go @returns {Promise<number>} the exit code
 */
export const beforeInstall = async (call, go) => {
  const { who, root, isAsked, isAgain, isSent, now, git, print } = call;
  if (!isAsked) {
    if (isSent === true) {
      return (await go()).code;
    }
    print(
      `${who}: DID NOT RUN: while you work run \`pnpm t\`; this check runs once, before the install, with --before-install`,
    );
    return 2;
  }
  const key = await keyOf(call);
  if (key === undefined) {
    return (await go()).code;
  }
  const commonDir = (
    await git(root, ['rev-parse', '--path-format=absolute', '--git-common-dir'])
  ).trim();
  const held = isAgain ? undefined : readGreen(commonDir, key);
  if (held !== undefined) {
    const commit = (await git(root, ['log', '-1', '--format=%h %s'])).trim();
    print(`${who}: PASS already at ${held} UTC on ${commit}. --again runs it all the same`);
    return 0;
  }
  const { code, isWhole } = await go();
  // A tree that moved under the run is no commit's proof.
  if (code === 0 && isWhole && (await keyOf(call)) === key) {
    keepGreen(commonDir, key, new Date(now()).toISOString());
  }
  return code;
};
