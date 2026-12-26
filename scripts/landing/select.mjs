// The landing check's choice of tests (ADR-0008): its base, what changed since it and every test file
// that change can reach. Whatever cannot be told apart from "nothing to run" throws, and the check did not run.
// Exports resolveBase, chooseForLanding, pickedFor, groupLines.
import { isOwnLegTest } from '../own-leg-tests.mjs';
import { git, listTests, mainVitestPick, run, select } from '../gate.mjs';
import { changeReaders, fullRunReason, once, treeReaders } from './readers.mjs';
import { loadRepo } from './repo.mjs';

/** @typedef {import('./readers.mjs').Picked} Picked */
/** @typedef {import('../gate.mjs').Selection} Selection */
/**
 * `picked`: with its reasons, the own-leg files among them. `main`: those the main vitest run takes. `all`: every test file.
 * @typedef {{ readonly sel: Selection, readonly all: readonly string[], readonly picked: readonly Picked[], readonly main: readonly string[], readonly fullWhy: string | undefined }} Choice
 */

// No record is read: a fresh worktree has none, and vitest runs every file it holds no record of.
const BY_IMPORTS = '--experimental.recordDependencies=false';

/** @param {string} root @param {string} ref */
const commitOf = async (root, ref) => {
  const r = await run(
    'git',
    ['-C', root, 'rev-parse', '--verify', '--quiet', `${ref}^{commit}`],
    root,
  );
  return r.code === 0 ? r.stdout.trim() : undefined;
};

/** main's own line: its tips over time, never a commit of a branch merged into it. @param {string} root @param {string} commit */
const isMainTip = async (root, commit) =>
  (await git(root, ['rev-list', '--first-parent', 'main'])).split('\n').includes(commit);

/** @param {string} root @param {string} older @param {string} newer */
const isAncestor = async (root, older, newer) => {
  const r = await run('git', ['-C', root, 'merge-base', '--is-ancestor', older, newer], root);
  if (r.error !== undefined || (r.code !== 0 && r.code !== 1)) {
    throw new Error(`git merge-base ${older} ${newer} failed: ${r.error ?? r.stderr.trim()}`);
  }
  return r.code === 0;
};

/**
 * The base as a commit: a tip main had, so no commit of the branch hides behind it, and in HEAD's history, so the change is the
 * branch's alone.
 * @param {string} root @param {string} ref @returns {Promise<string>}
 */
export const resolveBase = async (root, ref) => {
  const base = await commitOf(root, ref);
  if (base === undefined) {
    throw new Error(`--base ${ref} is no commit of this repo`);
  }
  if ((await commitOf(root, 'main')) === undefined) {
    throw new Error('this repo has no branch main to judge the base by');
  }
  if (!(await isMainTip(root, base))) {
    throw new Error(
      `--base ${ref} is not on main's first-parent line: name main's tip before the branch`,
    );
  }
  if (!(await isAncestor(root, base, 'HEAD'))) {
    throw new Error(`--base ${ref} is not in HEAD's history: merge main into the branch first`);
  }
  return base;
};

/**
 * @param {string} root @param {string} base a resolved commit
 * @param {{ readonly red: readonly string[], readonly changes?: typeof select }} how `red`: the last full run's red files @returns {Promise<Choice>}
 */
export const chooseForLanding = async (root, base, { red, changes = select }) => {
  const sel = await changes(root, base);
  if (sel.touched.length === 0) {
    throw new Error(`nothing changed since ${base}: a wrong base, or nothing to land`);
  }
  const [all, imports, repo] = await Promise.all([
    listTests(root, []),
    listTests(root, [BY_IMPORTS, '--changed', base]),
    loadRepo(root, git),
  ]);
  return pickedFor({ sel, all, imports, repo, red });
};

/**
 * The choice from what was read. An empty one throws: nothing would run.
 * @param {{ readonly sel: Selection, readonly all: readonly string[], readonly imports: readonly string[], readonly repo: import('./repo.mjs').LoadedRepo, readonly red: readonly string[] }} read
 * @returns {Choice}
 */
export const pickedFor = ({ sel, all, imports, repo, red }) => {
  if (all.length === 0) {
    throw new Error('vitest lists no test file');
  }
  const fullWhy = fullRunReason(repo, sel.touched);
  const own = (/** @type {string} */ f) =>
    sel.changed.includes(f) ? 'changed' : 'imports a changed file';
  /** @type {readonly Picked[]} */
  const wanted =
    fullWhy === undefined
      ? [
          ...imports.map((f) => ({ f, why: own(f) })),
          ...mainVitestPick([], sel.touched),
          ...changeReaders(repo, sel.touched),
          ...red.map((f) => ({ f, why: 'red in the last full run' })),
          ...treeReaders(repo),
        ]
      : all.map((f) => ({ f, why: fullWhy }));
  // A red file main has since deleted is no test any more.
  const picked = once(wanted).filter(({ f }) => all.includes(f));
  const main = picked.map(({ f }) => f).filter((f) => !isOwnLegTest(f));
  if (main.length === 0) {
    throw new Error(`${String(sel.touched.length)} changed files picked no test file`);
  }
  return { sel, all, picked, main, fullWhy };
};

/** One line a reason with its count, then its files. @param {readonly Picked[]} picked @returns {readonly string[]} */
export const groupLines = (picked) => {
  /** @type {Map<string, string[]>} */ const groups = new Map();
  for (const { f, why } of picked) {
    groups.set(why, [...(groups.get(why) ?? []), f]);
  }
  return [...groups].flatMap(([why, files]) => [
    `  ${String(files.length)}: ${why}`,
    ...files.map((f) => `      ${f}`),
  ]);
};
