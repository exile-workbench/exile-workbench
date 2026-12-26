// A part's list, parts/<name>.json: what of this tree its own repository shows. Exports Refused, partFolder, partList, pathspecs.
import { parseRecord, isRecord } from '../pack/json.mjs';

/**
 * `repository` is the address it is published to. `take` are folders and files, `leave` maps what of them stays here to its reason, `vendorFiles` are single files copied
 * out of a submodule, `submodules` are whole ones the part keeps as submodules at the same commit. `build` is false for a part
 * of pages alone, which nothing installs or tests.
 * @typedef {{ readonly repository: string, readonly build: boolean, readonly take: readonly string[], readonly leave: Readonly<Record<string, string>>, readonly vendorFiles: Readonly<Record<string, readonly string[]>>, readonly submodules: readonly string[] }} PartList
 */

const KEYS = Object.freeze(['repository', 'build', 'take', 'leave', 'vendorFiles', 'submodules']);
const NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;

/** An answer of no: exit 1. Any other error is a run that did not happen: exit 2. */
export class Refused extends Error {}

/** Where the part's own root files lie. @param {string} name */
export const partFolder = (name) => {
  if (!NAME.test(name)) {
    throw new Error(`"${name}" is no part name`);
  }
  return `parts/${name}`;
};

/** @param {unknown} value @returns {value is readonly string[]} */
const areStrings = (value) => Array.isArray(value) && value.every((v) => typeof v === 'string');

/** @param {string} text @param {string} name @returns {PartList} */
export const partList = (text, name) => {
  const raw = parseRecord(text);
  const { repository, take, leave, vendorFiles, submodules } = raw;
  const build = raw['build'] ?? true;
  const wrong = (/** @type {string} */ what) =>
    new Error(`parts/${name}.json: ${what}. Fix: parts/README.md shows the form`);
  const unknown = Object.keys(raw).filter((key) => !KEYS.includes(key));
  if (unknown.length > 0) {
    throw wrong(`unknown key ${unknown.join(', ')}`);
  }
  if (typeof repository !== 'string' || repository === '') {
    throw wrong('repository is the address the part is published to');
  }
  if (typeof build !== 'boolean') {
    throw wrong('build is true or false');
  }
  if (!areStrings(take) || !areStrings(submodules) || (build && take.length === 0)) {
    throw wrong('take and submodules are lists of paths, take not an empty one');
  }
  if (!isRecord(leave) || !isRecord(vendorFiles)) {
    throw wrong('leave and vendorFiles are objects');
  }
  /** @type {Record<string, string>} */ const reasons = {};
  for (const [path, reason] of Object.entries(leave)) {
    if (typeof reason !== 'string' || reason === '') {
      throw wrong(`leave ${path} has no reason`);
    }
    reasons[path] = reason;
  }
  /** @type {Record<string, readonly string[]>} */ const files = {};
  for (const [submodule, paths] of Object.entries(vendorFiles)) {
    if (!areStrings(paths) || paths.length === 0) {
      throw wrong(`vendorFiles ${submodule} is no list of files`);
    }
    files[submodule] = paths;
  }
  return { repository, build, take, leave: reasons, vendorFiles: files, submodules };
};

/** The list as git takes it. @param {Pick<PartList, 'take' | 'leave'>} list */
export const pathspecs = ({ take, leave }) => [
  ...take.map((path) => `:(literal)${path}`),
  ...Object.keys(leave).map((path) => `:(exclude,glob)${path}`),
];
