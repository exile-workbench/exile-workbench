// The tests of a change itself, for `pnpm t` (ADR-0008): over the landing check's read graph, one step and no
// further. Exports nearTests, isReal, treeTests, LEFT_TO_THE_WHOLE_RUN, withinCap, reachedTests, VENDORS, vendorsMissing.
import { join, posix } from 'node:path';
import { readLayer } from '../../packages/config/testing/budget-reporter.ts';
import { REAL_DISK } from '../cargo-legs.mjs';
import { isOwnLegTest } from '../own-leg-tests.mjs';
import { isTest, reach } from './read-graph.mjs';
import {
  changeReaders,
  fullRunReason,
  importingTests,
  namingTests,
  once,
  treeReaders,
} from './readers.mjs';

/** @typedef {import('./repo.mjs').LoadedRepo} LoadedRepo */
/** @typedef {import('./readers.mjs').Picked} Picked */

/** `x.test.ts` and `x.<part>.test.ts` beside `x.ts`. @param {LoadedRepo} repo @param {string} file */
const testsBeside = (repo, file) => {
  const { dir, name } = posix.parse(file);
  return repo.files.filter(
    (f) => isTest(f) && posix.dirname(f) === dir && posix.basename(f).startsWith(`${name}.`),
  );
};

/** @param {LoadedRepo} repo @param {string} file */
const importsItself = (repo, file) =>
  [...reach(repo.graph, [file], (_next, from, isRead) => from === file && !isRead).keys()].filter(
    isTest,
  );

/** @param {LoadedRepo} repo @param {string} file @returns {readonly Picked[]} */
const testsOf = (repo, file) => {
  if (isTest(file)) {
    return repo.files.includes(file) ? [{ f: file, why: 'changed' }] : [];
  }
  const own = [
    ...testsBeside(repo, file).map((f) => ({ f, why: `beside ${file}` })),
    ...importsItself(repo, file).map((f) => ({ f, why: `imports ${file}` })),
  ];
  if (own.length > 0) {
    return own;
  }
  // The graph counts a folder above it as its path too: a test of the whole folder is no test of this file.
  return namingTests(repo, file)
    .filter((f) => repo.text(f).includes(posix.basename(file)))
    .map((f) => ({ f, why: `names ${file}` }));
};

/**
 * The changed tests, those beside a changed file and those that import it themselves; for a file with none of these (a script a test
 * starts, a fixture) those that write its path. @param {LoadedRepo} repo @param {readonly string[]} touched @returns {readonly Picked[]}
 */
export const nearTests = (repo, touched) => once(touched.flatMap((file) => testsOf(repo, file)));

/** Whether a test starts a real program: PoB, Electron, a browser, a whole daemon or gate. @param {LoadedRepo} repo @param {string} file */
export const isReal = (repo, file) =>
  file.endsWith('.e2e.test.ts') || isOwnLegTest(file) || readLayer(repo.text(file)) === 'e2e';

const CRUISE = 'cruises the whole repo, 5 to 9 s';
const VENDORED = 'reads a vendored client, which not every worktree has';
/** The judges of the whole tree `pnpm t` leaves out, each with why. A new one runs until it stands here. @type {Readonly<Record<string, string>>} */
export const LEFT_TO_THE_WHOLE_RUN = Object.freeze({
  'packages/config/fitness/boundaries.test.ts': CRUISE,
  'packages/config/fitness/export-pg-boundaries.test.ts': CRUISE,
  'packages/config/fitness/grading-boundaries.test.ts': CRUISE,
  'packages/config/fitness/max-inheritance-depth.test.ts': 'reads every type, 2.3 s',
  'apps/overlay/build/brand-install.test.ts': 'brands two programs, 10 s',
  'apps/daemon/src/modules/price/rung0-body.contract.test.ts': VENDORED,
  'apps/overlay/test/renderer-i18n-format.test.ts': VENDORED,
  'apps/overlay/test/securable.contract.test.ts': VENDORED,
});

/** The light tests that judge the whole tree, by the landing check's own rule: any change can break them, and no import says so. @param {LoadedRepo} repo @returns {readonly string[]} */
export const treeTests = (repo) =>
  treeReaders(repo)
    .map(({ f }) => f)
    .filter((f) => !isReal(repo, f) && !Object.hasOwn(LEFT_TO_THE_WHOLE_RUN, f));

/** Past `cap` files only the changed tests and those beside a changed file stay. @param {readonly Picked[]} picked @param {number} cap */
export const withinCap = (picked, cap) => {
  const isOwn = (/** @type {Picked} */ p) => p.why === 'changed' || p.why.startsWith('beside ');
  return picked.length <= cap
    ? { kept: picked, wide: [] }
    : { kept: picked.filter(isOwn), wide: picked.filter((p) => !isOwn(p)) };
};

/** Every test the landing check would pick for the change, but by this graph alone: vitest's own listing takes longer than the tests here. @param {LoadedRepo} repo @param {readonly string[]} touched @returns {readonly string[]} */
export const reachedTests = (repo, touched) =>
  fullRunReason(repo, touched) === undefined
    ? [
        ...new Set([
          ...importingTests(repo, touched),
          ...[...changeReaders(repo, touched), ...treeReaders(repo)].map(({ f }) => f),
        ]),
      ]
    : repo.files.filter(isTest);

/** The submodules, by their folder under vendor/. @public */
export const VENDORS = Object.freeze(['apt', 'ee2', 'pob1', 'pob2']);

/** The submodules that are not checked out. @param {string} root */
export const vendorsMissing = (root) =>
  VENDORS.map((name) => `vendor/${name}`).filter(
    (dir) => !REAL_DISK.exists(join(root, dir, '.git')),
  );
