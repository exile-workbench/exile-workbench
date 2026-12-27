// The workspace packages and who depends on whom, by their package.json files (ADR-0008). What cannot be read throws: an empty
// graph would pass for "nobody depends on it". Exports DEP_KEYS, memberGlobs, linked, workspaces, affectedWorkspaces.
import { join, posix } from 'node:path';
import { parseJsonText } from '../packages/contracts/src/json.ts';
import { REAL_DISK } from './cargo-legs.mjs';
import { isCorePatch } from './landing/readers.mjs';
import { asRecord } from './landing/repo.mjs';

/** `uses`: the names of the workspace packages it depends on. @typedef {{ dir: string, name: string, uses: string[] }} Workspace */

const MEMBERS = 'pnpm-workspace.yaml';
/** The fields of a package.json that name a dependency. */
export const DEP_KEYS = Object.freeze([
  'dependencies',
  'devDependencies',
  'peerDependencies',
  'optionalDependencies',
]);

/** The folders pnpm-workspace.yaml names; a form this does not know throws. @param {string} yaml @returns {readonly string[]} */
export const memberGlobs = (yaml) => {
  const lines = yaml.split(/\r?\n/u);
  const start = lines.findIndex((line) => /^packages:\s*$/u.test(line));
  const body = start < 0 ? [] : lines.slice(start + 1);
  const end = body.findIndex((line) => /^[^\s#-]/u.test(line));
  const globs = (end < 0 ? body : body.slice(0, end))
    .filter((line) => !/^\s*(?:#.*)?$/u.test(line))
    .map((line) =>
      line
        .replace(/^\s*- /u, '')
        .replaceAll(/['"]/gu, '')
        .trim(),
    );
  const strange = globs.find((glob) => !/^[\w.-]+(?:\/[\w.-]+)*(?:\/\*)?$/u.test(glob));
  if (globs.length === 0 || strange !== undefined) {
    throw new Error(`${MEMBERS} names no packages this can read: ${strange ?? 'none'}`);
  }
  return globs;
};

/**
 * `target`: the name a dependency points at, its own or the one of `workspace:<name>@*`, or the folder of a path. `isOurs`: pnpm finds
 * it in the workspace alone.
 * @param {string} dir @param {string} key @param {string} spec
 */
const dependencyOf = (dir, key, spec) => {
  const [, protocol, at = ''] = /^(workspace|link|file|portal):(.*)$/u.exec(spec) ?? [];
  const alias = /^(@?[^@]+)@/u.exec(at)?.[1];
  const isPath = at.startsWith('.') || (protocol !== undefined && protocol !== 'workspace');
  const target = isPath ? posix.join(dir, at).replace(/\/$/u, '') : (alias ?? key);
  return { key, spec, target, isOurs: protocol === 'workspace' };
};

/** @param {string} dir @param {string} text */
const manifestOf = (dir, text) => {
  const json = parseJsonText(text);
  if (!json.ok) {
    throw new Error(`${dir}/package.json is not readable JSON: ${json.error}`);
  }
  const pkg = asRecord(json.value);
  if (typeof pkg['name'] !== 'string') {
    throw new TypeError(`${dir}/package.json has no name: who depends on it is unknown`);
  }
  const needs = DEP_KEYS.flatMap((kind) =>
    Object.entries(asRecord(pkg[kind])).map(([key, spec]) => dependencyOf(dir, key, String(spec))),
  );
  return { dir, name: pkg['name'], needs };
};

/** @param {ReadonlyMap<string, string>} manifests the text of each package.json by its package's folder @returns {Workspace[]} */
export const linked = (manifests) => {
  const read = [...manifests].map(([dir, text]) => manifestOf(dir, text));
  const known = new Set(read.flatMap((w) => [w.name, w.dir]));
  return read.map(({ dir, name, needs }) => {
    const lost = needs.find((n) => n.isOurs && !known.has(n.target));
    if (lost !== undefined) {
      throw new Error(
        `${dir}/package.json depends on ${lost.key} (${lost.spec}), which is no workspace package`,
      );
    }
    const targets = new Set(needs.map((n) => n.target));
    const uses = read.filter((w) => w.dir !== dir && (targets.has(w.name) || targets.has(w.dir)));
    return { dir, name, uses: uses.map((w) => w.name) };
  });
};

/** Every member of pnpm-workspace.yaml that holds a package.json. A tree without that file has the three usual folders. @param {string} root @returns {Workspace[]} */
export const workspaces = (root) => {
  const path = join(root, MEMBERS);
  const yaml = REAL_DISK.read(path);
  if (yaml === undefined && REAL_DISK.exists(path)) {
    throw new Error(`${MEMBERS} is not readable`);
  }
  const globs = yaml === undefined ? ['apps/*', 'packages/*', 'tools/*'] : memberGlobs(yaml);
  const files = REAL_DISK.glob(
    root,
    globs.map((glob) => `${glob}/package.json`),
  );
  const dirs = [...new Set(files)].map((file) => posix.dirname(file));
  return linked(
    new Map(
      dirs
        .toSorted((a, b) => (a < b ? -1 : 1))
        .map((dir) => [dir, REAL_DISK.read(join(root, dir, 'package.json')) ?? '']),
    ),
  );
};

// What a patch in a daemon core changes: no file of theirs is touched, the core they build and run is.
const CORE_WORKSPACES = Object.freeze(['apps/daemon', 'packages/game-data']);

/**
 * Layer 1 (ADR-0008): the changed workspaces plus every dependent, transitively.
 * @param {readonly Workspace[]} all @param {{ readonly full: boolean, readonly touched: readonly string[] }} sel
 */
export const affectedWorkspaces = (all, sel) => {
  if (sel.full) {
    return [...all];
  }
  const patched = sel.touched.some((f) => isCorePatch(f)) ? CORE_WORKSPACES : [];
  const hit = new Set(
    all
      .filter((w) => patched.includes(w.dir) || sel.touched.some((f) => f.startsWith(`${w.dir}/`)))
      .map((w) => w.name),
  );
  for (let size = -1; size !== hit.size;) {
    size = hit.size;
    all.filter((w) => w.uses.some((u) => hit.has(u))).forEach((w) => hit.add(w.name));
  }
  return all.filter((w) => hit.has(w.name));
};
