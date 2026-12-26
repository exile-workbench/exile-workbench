// TS-TEST-1: every *.test.ts is run by exactly one vitest project, its include and not its exclude (a test elsewhere silently never runs), and every one outside
// packages/config/fitness/ sits in a folder holding the source it tests; a test whose subject lives elsewhere is an exact,
// reasoned entry.
import { matchesGlob } from 'node:path';
import { NOT_OURS, walk } from './local-modules.ts';
import type { ProjectGlobs } from './vitest-config.ts';

/** One test file whose subject is not in its folder, and why. */
export type LoneTest = { readonly file: string; readonly reason: string };

const FITNESS = 'packages/config/fitness/';
const SOURCE = /\.(?:[cm]?[jt]s|vue)$/u;

const folderOf = (path: string): string => path.slice(0, Math.max(0, path.lastIndexOf('/')));
const isTest = (path: string): boolean => path.endsWith('.test.ts');
const isSource = (path: string): boolean =>
  SOURCE.test(path) && !isTest(path) && !path.endsWith('.d.ts');

/** Every repo-relative file under `root` but the folders no test of ours lives in (NOT_OURS). */
export const repoFiles = (root: string): readonly string[] =>
  walk(root, '', (_path, name) => NOT_OURS.some((skipped) => skipped === name));

const matchesAny = (file: string, globs: readonly string[]): boolean =>
  globs.some((glob) => matchesGlob(file, glob));

/** How many projects run a file: each that includes it and whose own exclude does not drop it. */
const runs = (file: string, projects: readonly ProjectGlobs[]): number =>
  projects.filter(
    (project) => matchesAny(file, project.include) && !matchesAny(file, project.exclude),
  ).length;

/**
 * TS-TEST-1: over `files`, each test that not exactly one vitest project runs, each test outside the fitness folder whose folder holds
 * no source file and that `lone` does not list, and each `lone` entry that is no such test any more.
 */
export const colocationViolations = (
  files: readonly string[],
  projects: readonly ProjectGlobs[],
  lone: readonly LoneTest[],
): readonly string[] => {
  const tests = files.filter(isTest);
  const sourceFolders = new Set(files.filter(isSource).map(folderOf));
  const alone = tests.filter(
    (file) => !file.startsWith(FITNESS) && !sourceFolders.has(folderOf(file)),
  );
  const listed = new Set(lone.map((entry) => entry.file));
  const counted = tests.map((file) => ({ file, count: runs(file, projects) }));
  return [
    ...counted
      .filter(({ count }) => count > 1)
      .map(
        ({ file, count }) =>
          `TS-TEST-1: ${file} is run by ${String(count)} vitest projects. Fix: exclude it from all but one (vitest.config.ts, scripts/unit-files.mjs)`,
      ),
    ...counted
      .filter(({ count }) => count === 0)
      .map(
        ({ file }) =>
          `TS-TEST-1: ${file} is run by no vitest project (no include matches, or the including project excludes it). Fix: move it beside its subject under apps/, packages/, tools/ or scripts/`,
      ),
    ...alone
      .filter((file) => !listed.has(file))
      .map(
        (file) =>
          `TS-TEST-1: ${file} has no source file beside it. Fix: move it next to the code it tests, or name it in LONE_TESTS with its subject`,
      ),
    ...lone
      .filter((entry) => !alone.includes(entry.file))
      .map(
        (entry) =>
          `TS-TEST-1: LONE_TESTS lists ${entry.file}, which is no lone test any more. Fix: delete the entry`,
      ),
  ];
};
