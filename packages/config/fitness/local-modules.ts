// S27 R21: no env, flag, route or setting names a local module. Rules over { path, text } files, and the walks of apps/ and packages/ they run on.
// eslint-disable-next-line no-restricted-imports -- every file of the tree is the subject of this check
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
export type TreeFile = { readonly path: string; readonly text: string };

/** The file and line a rule broke on, never the matched text. */
export type Finding = { readonly rule: string; readonly at: string };

/** The one non-test source that names the list file: S48 R15's retirement of it. */
const OWNER = 'apps/daemon/src/start/plugins-migration.ts';
const LIST_FILE = /local-modules\.json/gu;
// process.env.X, env['X'].
const ENV_READ = /\benv(?:\?\.|\.|\[\s*['"`])[\w-]{0,40}local[-_]?modules?/giu;
// A parseArgs option, then a flag's written form.
const FLAG_OPTION = /local[-_]?modules?[\w-]{0,40}['"]?:\s{0,20}\{\s{0,40}type:/giu;
const FLAG_WRITTEN = /--[\w-]{0,40}local[-_]?modules?/giu;
const NAME = /localModules/gu;
/** S48 R15 retired `Status.localModules`: no source but this rule may name it. */
const NAMES_IT = ['packages/config/fitness/local-modules.ts'] as const;

const SOURCE = /\.(?:ts|mts|mjs|vue|json)$/u;
const TEST = /\.(?:test|test-d|testing|testkit)\.ts$/u;
const NOT_SOURCE = ['node_modules', 'dist', 'generated', 'fixtures'] as const;
// Gitignored build outputs: never committed.
const NOT_COMMITTED = [
  'packages/game-data/generated',
  'apps/browser-ext/.output',
  'apps/browser-ext/.wxt',
  'apps/browser-ext/public/data',
] as const;

type Skip = (path: string, name: string) => boolean;

/**
 * Folders no repo-wide walk judges: git's store, dependencies, upstream trees, the nested private repo, build output and
 * local notes. A walk that must skip more names its extra folders beside this list.
 */
export const NOT_OURS = [
  '.git',
  'node_modules',
  'vendor',
  'private',
  '.build',
  'target',
  'dist',
  '.output',
  '.wxt',
  '.superpowers',
  '.claude',
] as const;

/** The fitness tests' one file walk: every repo-relative path under `dir` (`''` = the root) that `skip` keeps. */
export const walk = (root: string, dir: string, skip: Skip): readonly string[] =>
  readdirSync(join(root, dir), { withFileTypes: true }).flatMap((entry) => {
    const path = dir === '' ? entry.name : `${dir}/${entry.name}`;
    if (skip(path, entry.name)) {
      return [];
    }
    return entry.isDirectory() ? walk(root, path, skip) : [path];
  });

/** The top folders a walk reads unless its caller names others. */
const APPS_AND_PACKAGES = ['apps', 'packages'] as const;

const under = (
  root: string,
  skip: Skip,
  dirs: readonly string[] = APPS_AND_PACKAGES,
): readonly string[] =>
  dirs.filter((dir) => existsSync(join(root, dir))).flatMap((dir) => walk(root, dir, skip));

const textAt = (root: string, path: string): string => readFileSync(join(root, path), 'utf8');

/** The non-test sources of the env, flag, file-name and allow-list rules. A planted `.ts.txt` is judged by the name under it. */
export const sourceFiles = (root: string): readonly TreeFile[] =>
  under(root, (_path, name) => NOT_SOURCE.some((skipped) => skipped === name))
    .map((onDisk) => ({ onDisk, path: onDisk.replace(/\.txt$/u, '') }))
    .filter(({ path }) => SOURCE.test(path) && !TEST.test(path))
    .map(({ onDisk, path }) => ({ path, text: textAt(root, onDisk) }));

/** Every file under `dirs` (apps/ and packages/ by default), tests and fixtures included; of one with a NUL byte (binary) only the path. */
export const everyFile = (
  root: string,
  dirs: readonly string[] = APPS_AND_PACKAGES,
): readonly TreeFile[] =>
  under(
    root,
    (path, name) =>
      name === 'node_modules' || name === 'dist' || NOT_COMMITTED.some((kept) => kept === path),
    dirs,
  ).map((path) => {
    const text = textAt(root, path);
    return { path, text: text.includes('\u0000') ? '' : text };
  });

/** The 1-based line index falls on. */
export const lineOf = (text: string, index: number): number =>
  text.slice(0, index).split('\n').length;

/** One finding per line a match starts on, over the whole text: a broken-up option spans lines. */
export const linesWith = (file: TreeFile, rule: string, everyMatch: RegExp): readonly Finding[] => {
  const lines = new Set([...file.text.matchAll(everyMatch)].map((m) => lineOf(file.text, m.index)));
  return [...lines].map((line) => ({ rule, at: `${file.path}:${String(line)}` }));
};

/** R21's env, flag, file-name and allow-list rules. */
export const localModuleFindings = (files: readonly TreeFile[]): readonly Finding[] =>
  files.flatMap((file) => [
    ...linesWith(file, 'env names local modules', ENV_READ),
    ...linesWith(file, 'flag names local modules', FLAG_OPTION),
    ...linesWith(file, 'flag names local modules', FLAG_WRITTEN),
    ...(file.path === OWNER ? [] : linesWith(file, 'the list file is named', LIST_FILE)),
    ...(NAMES_IT.some((path) => path === file.path)
      ? []
      : linesWith(file, 'a file outside the allow-list names localModules', NAME)),
  ]);
