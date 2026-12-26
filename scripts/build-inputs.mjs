// What a build read, written beside it (S16 R47): the bundlers' modules, the copied data, the repo files the build program loads and the workspace packages it cannot reach, so start-check.mjs can tell a commit that changes the build from one that does not.
// Exports RECORD_NAME, isInput, parseRecord, dirtyPaths, inputsPlugin, saveIds, loadIds, recordOf, writeRecord, dropRecord.
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { parseJsonText } from '../packages/contracts/src/json.ts';

/**
 * `revision`: the build's own, so a record of another build is never read for this one. `dirty`: the uncommitted paths
 * at build time. `inputs`: files and folders read. `unread`: workspace packages outside the build's dependency closure.
 * Every path is repo-relative with forward slashes.
 * @typedef {{ readonly revision: string, readonly dirty: readonly string[], readonly inputs: readonly string[], readonly unread: readonly string[] }} BuildRecord
 */

/** The record's file name, in the folder of the build it describes. */
export const RECORD_NAME = 'build-inputs.json';

// Read by a build only when the record names them. A file of no known area is an input.
const ASIDE = Object.freeze(['docs', 'scripts']);
const TESTS_AND_PROSE =
  /\.md$|\.(?:test|test-d|testkit|testing)\.[cm]?[jt]s$|(?:^|\/)(?:test|testing|fixtures)\//u;

/** @param {string} file @param {string} folder */
const within = (file, folder) => file === folder || file.startsWith(`${folder}/`);

/**
 * Whether a change of `file` can change the build: yes when the record names it, no for tests, prose, docs/, scripts/
 * and the packages the build cannot reach, yes for everything else. A wrong yes costs a rebuild, a wrong no a stale start.
 * @param {string} file @param {BuildRecord} record
 */
export const isInput = (file, record) =>
  record.inputs.some((input) => within(file, input)) ||
  !(
    TESTS_AND_PROSE.test(file) ||
    [...ASIDE, ...record.unread].some((folder) => within(file, folder))
  );

/** @param {unknown} value @returns {value is readonly string[]} */
export const isStrings = (value) =>
  Array.isArray(value) && value.every((item) => typeof item === 'string');

/** The fields of a JSON object, none for anything else. @param {unknown} value @returns {Map<string, unknown>} */
export const fieldsOf = (value) =>
  new Map(Object.entries(typeof value === 'object' && value !== null ? value : {}));

/** A JSON file of the tree; one that does not parse fails the build naming it. @param {string} file */
const readJson = (file) => {
  const json = parseJsonText(readFileSync(file, 'utf8'));
  if (!json.ok) {
    throw new Error(`${file} does not parse: ${json.error}`);
  }
  return json.value;
};

/** The record a build left, null when the text is none: a torn record rebuilds. @param {string} text @returns {BuildRecord | null} */
export const parseRecord = (text) => {
  const json = parseJsonText(text);
  const fields = fieldsOf(json.ok ? json.value : null);
  const [revision, dirty, inputs, unread] = ['revision', 'dirty', 'inputs', 'unread'].map((name) =>
    fields.get(name),
  );
  return typeof revision === 'string' && isStrings(dirty) && isStrings(inputs) && isStrings(unread)
    ? { revision, dirty, inputs, unread }
    : null;
};

/** The paths of `git status --porcelain`, both names of a rename. @param {string} porcelain */
export const dirtyPaths = (porcelain) =>
  porcelain
    .split('\n')
    .filter((line) => line.trim() !== '')
    .flatMap((line) => line.slice(3).split(' -> '))
    .map((path) => path.trim().replaceAll('"', ''));

/**
 * The bundler plugin (Rolldown, Vite) that hands over every module file of the graph, tree-shaken ones included.
 * @param {(ids: readonly string[]) => void} take
 */
export const inputsPlugin = (take) => ({
  name: 'ew-build-inputs',
  /** @this {{ readonly getModuleIds: () => IterableIterator<string> }} */
  buildEnd() {
    // An external's id is its bare name, a virtual module's starts with a NUL: neither is a file.
    take([...this.getModuleIds()].filter((id) => isAbsolute(id)));
  },
});

/** Hands the module ids of a build in its own process (the Hub's) to the one that writes the record. @param {string} file @param {readonly string[]} ids */
export const saveIds = (file, ids) => {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(ids));
};

/** @param {string} file @returns {readonly string[]} */
export const loadIds = (file) => {
  const ids = readJson(file);
  if (!isStrings(ids)) {
    throw new Error(`${file} holds no module list`);
  }
  return ids;
};

/**
 * A module id (`<file>?<query>`) or path as a repo path, null outside the repo, in node_modules and in .build/ (the
 * patched trees are made from patches/ and vendor/, which count on their own).
 * @param {string} root @param {string} id
 */
const repoPath = (root, id) => {
  const path = relative(root, resolve(root, id.split('?')[0] ?? id)).replaceAll('\\', '/');
  const outside = path === '' || path.startsWith('..') || isAbsolute(path);
  return outside || path.startsWith('.build/') || path.split('/').includes('node_modules')
    ? null
    : path;
};

// A relative path in quotes, an imported workspace package, and the `join(root, 'scripts', '<file>')` of a spawned script.
const REFERENCES = Object.freeze({
  relative: /['"`](\.{1,2}\/[^'"`\n]+)['"`]/gu,
  workspace: /\bfrom ['"](@exile-workbench\/[^'"\n]+)['"]/gu,
  script: /'scripts',\s*'([^']+)'/gu,
});

/** The files the text of `file` names. @param {string} root @param {string} file */
const referencesOf = (root, file) => {
  const text = readFileSync(file, 'utf8');
  const named = (/** @type {RegExp} */ pattern) =>
    [...text.matchAll(pattern)].map((match) => match[1] ?? '');
  return [
    ...named(REFERENCES.relative).map((path) => join(dirname(file), path)),
    ...named(REFERENCES.workspace).map((name) => createRequire(file).resolve(name)),
    ...named(REFERENCES.script).map((name) => join(root, 'scripts', name)),
  ].filter((path) => existsSync(path) && statSync(path).isFile());
};

/** The build program: `entry` and every repo file its text names, followed to the end. @param {string} root @param {string} entry */
const programFiles = (root, entry) => {
  const seen = new Set([join(root, entry)]);
  // A Set hands over what is added while it is walked.
  for (const file of seen) {
    for (const target of referencesOf(root, file)) {
      if (repoPath(root, target) !== null) {
        seen.add(target);
      }
    }
  }
  return [...seen];
};

/** @typedef {{ readonly name: string, readonly folder: string, readonly needs: readonly string[] }} Manifest */

/** The package in `folder`, none without a manifest. @param {string} root @param {string} folder @returns {readonly Manifest[]} */
const manifestIn = (root, folder) => {
  const path = join(root, folder, 'package.json');
  if (!existsSync(path)) {
    return [];
  }
  const fields = fieldsOf(readJson(path));
  const needs = ['dependencies', 'devDependencies'].flatMap((name) => [
    ...fieldsOf(fields.get(name)).keys(),
  ]);
  return [{ name: String(fields.get('name')), folder, needs }];
};

/**
 * The workspace packages (pnpm-workspace.yaml: apps/*, packages/*, tools/*) that `built` reaches through no manifest:
 * pnpm links only declared packages, so a build reads none of them unless by a path the record names.
 * @param {string} root @param {readonly string[]} built
 */
const unreadPackages = (root, built) => {
  const folders = ['apps', 'packages', 'tools'].flatMap((area) =>
    existsSync(join(root, area))
      ? readdirSync(join(root, area)).map((name) => `${area}/${name}`)
      : [],
  );
  const packages = [...new Set([...folders, ...built])].flatMap((f) => manifestIn(root, f));
  const reached = new Set(packages.filter((p) => built.includes(p.folder)).map((p) => p.name));
  for (const name of reached) {
    for (const need of packages.find((p) => p.name === name)?.needs ?? []) {
      reached.add(need);
    }
  }
  return packages.filter((p) => !reached.has(p.name)).map((p) => p.folder);
};

/**
 * `program`: the build script. `packages`: the packages it builds. `read`: the module ids and the copied paths.
 * @typedef {{
 *   readonly root: string;
 *   readonly revision: string;
 *   readonly porcelain: string;
 *   readonly program: string;
 *   readonly packages: readonly string[];
 *   readonly read: readonly string[];
 * }} Build
 */

/** The record of one finished build. @param {Build} build @returns {BuildRecord} */
export const recordOf = ({ root, revision, porcelain, program, packages, read }) => {
  const files = [...read, ...programFiles(root, program)];
  return {
    revision,
    dirty: dirtyPaths(porcelain),
    unread: unreadPackages(root, packages),
    inputs: [...new Set(files.flatMap((id) => repoPath(root, id) ?? []))].sort((a, b) =>
      a < b ? -1 : 1,
    ),
  };
};

/** Writes the record into `out`, the build's folder: a build's last step, so a folder without one is not whole. @param {string} out @param {Build} build */
export const writeRecord = (out, build) => {
  writeFileSync(join(out, RECORD_NAME), `${JSON.stringify(recordOf(build), null, 1)}\n`);
};

/** A build's first step: from here to writeRecord the folder counts as unfinished. @param {string} out */
export const dropRecord = (out) => {
  rmSync(join(out, RECORD_NAME), { force: true });
};
