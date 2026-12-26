// Which test files share a worker (ADR-0008): those whose own header says `// @layer unit`, the line the
// budget reporter and the unit-layer guard read, and that name no page. Every other file, one with no header among them, keeps a
// fresh worker. Exports apartUnitFiles, ISOLATED_UNIT, folderGlobs, repoFile, sharedUnitFiles, splitUnits.
import { isAbsolute, join, matchesGlob, posix, relative, resolve } from 'node:path';
import { readLayer } from '../packages/config/testing/budget-reporter.ts';
import { REAL_DISK } from './cargo-legs.mjs';
import { isOwnLegTest } from './own-leg-tests.mjs';

/** @typedef {import('vitest/config').TestProjectInlineConfiguration} Project */

/** Unit files that need a worker of their own, each with why. @type {Readonly<Record<string, string>>} */
export const ISOLATED_UNIT = Object.freeze({
  'apps/overlay/src/main/launcher/tray-actions.test.ts':
    'reads the tray as it is before mount handed it anything; a file that mounts leaves it handed over',
});

// The code of a page keeps state for the page's life (the Hub's route, its window listeners, stopAll for good), and a shared
// worker has one page for all of its files.
const PAGE = /@(?:vitest|jest)-environment\s+(?!node\b)/u;

/** @param {string} source */
const mayShare = (source) => readLayer(source) === 'unit' && !PAGE.test(source);

/** The repo-relative test files of `globs` that may share a worker. @param {string} root @param {readonly string[]} globs @returns {readonly string[]} */
export const sharedUnitFiles = (root, globs) =>
  REAL_DISK.glob(root, globs)
    .filter((file) => !isOwnLegTest(file) && ISOLATED_UNIT[file] === undefined)
    .filter((file) => mayShare(REAL_DISK.read(join(root, file)) ?? ''));

/** The unit files that keep a worker of their own, and the module files with a page: they mount components over fakes and start nothing. The extension's run in its own two projects. @param {string} root @param {readonly string[]} globs @returns {readonly string[]} */
export const apartUnitFiles = (root, globs) => {
  const shared = new Set(sharedUnitFiles(root, globs));
  return REAL_DISK.glob(root, globs)
    .filter(
      (file) => !shared.has(file) && !isOwnLegTest(file) && !file.startsWith('apps/browser-ext/'),
    )
    .filter((file) => {
      const source = REAL_DISK.read(join(root, file)) ?? '';
      const layer = readLayer(source);
      return layer === 'unit' || (layer === 'module' && PAGE.test(source));
    });
};

/** The path in the repo of a file on disk as the disk spells it, given as a command line names it: Windows takes any case, a glob does not. @param {string} root @returns {(word: string) => string | undefined} */
export const repoFile = (root) => (word) => {
  const path = resolve(word);
  if (!REAL_DISK.exists(path)) {
    return undefined;
  }
  const file = relative(REAL_DISK.spelled(root), REAL_DISK.spelled(path)).replaceAll('\\', '/');
  return file.startsWith('..') || isAbsolute(file) ? undefined : file;
};

/** One glob a folder: vitest tries each glob on every path it walks, and 800 of them made each listing seconds longer. @param {readonly string[]} files */
export const folderGlobs = (files) =>
  Object.entries(Object.groupBy(files, (file) => posix.dirname(file))).map(([dir, held = []]) => {
    const names = held.map((file) => posix.basename(file)).join(',');
    return held.length === 1 ? `${dir}/${names}` : `${dir}/{${names}}`;
  });

/**
 * Each project as two: itself without its shared files, and `<name>-unit` with those alone and no isolation. A project with none
 * stays as it is. `projectsOf` is asked twice: two projects never share one plugin's state.
 * @param {() => readonly Project[]} projectsOf @param {readonly string[]} shared @returns {Project[]}
 */
export const splitUnits = (projectsOf, shared) => {
  const twins = projectsOf();
  return projectsOf().flatMap((project, at) => {
    const { include = [], exclude = [] } = project.test ?? {};
    const own = shared.filter(
      (file) =>
        include.some((glob) => matchesGlob(file, glob)) &&
        !exclude.some((glob) => matchesGlob(file, glob)),
    );
    const twin = twins[at];
    const name = twin?.test?.name;
    if (own.length === 0 || typeof name !== 'string') {
      return [project];
    }
    const globs = folderGlobs(own);
    const units = {
      name: `${name}-unit`,
      include: globs,
      isolate: false,
      setupFiles: ['packages/config/testing/shared-worker-guard.ts'],
    };
    return [
      { ...project, test: { ...project.test, exclude: [...exclude, ...globs] } },
      { ...twin, test: { ...twin?.test, ...units } },
    ];
  });
};
