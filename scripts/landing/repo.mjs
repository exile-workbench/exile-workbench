// The repo as the read graph takes it: the text of every code file git knows, tracked or new, and each workspace package's
// folder and exports. Exports MANIFEST, PLANTED, asRecord, loadRepo.
import { join } from 'node:path';
import { parseJsonText } from '../../packages/contracts/src/json.ts';
import { REAL_DISK } from '../cargo-legs.mjs';
import { readGraph } from './read-graph.mjs';

/** @typedef {import('./read-graph.mjs').ReadGraph} ReadGraph */
/** `files`: every path git knows that is on disk. @typedef {{ readonly root: string, readonly files: readonly string[], readonly graph: ReadGraph, readonly text: (file: string) => string }} LoadedRepo */

const CODE = /\.(?:ts|mts|cts|mjs|cjs|js|vue|css|ps1)$/u;
/** Planted trees a fitness test cruises: their paths and imports are no code of this repo. */
export const PLANTED = 'packages/config/fitness/fixtures/';
/** A workspace package's manifest. */
export const MANIFEST = /^(?:apps|packages|tools)\/[^/]+\/package\.json$/u;

/** @param {unknown} v @returns {Record<string, unknown>} */
export const asRecord = (v) =>
  typeof v === 'object' && v !== null ? Object.fromEntries(Object.entries(v)) : {};

/** @param {string} text @returns {{ name: string, exports: Map<string, string> }} */
const manifestOf = (text) => {
  const json = parseJsonText(text);
  const { name, exports } = asRecord(json.ok ? json.value : undefined);
  const entries = typeof exports === 'string' ? { '.': exports } : asRecord(exports);
  /** @type {Map<string, string>} */ const targets = new Map();
  for (const [key, value] of Object.entries(entries)) {
    const target = typeof value === 'string' ? value : asRecord(value)['default'];
    if (typeof target === 'string') {
      targets.set(key, target);
    }
  }
  return { name: String(name), exports: targets };
};

/**
 * @param {string} root @param {(root: string, args: readonly string[]) => Promise<string>} git
 * @returns {Promise<LoadedRepo>}
 */
export const loadRepo = async (root, git) => {
  const listed = await git(root, ['ls-files', '-z', '--cached', '--others', '--exclude-standard']);
  const files = [...new Set(listed.split('\0'))].filter(
    (f) => f !== '' && REAL_DISK.exists(join(root, f)),
  );
  const read = (/** @type {string} */ f) => {
    const text = REAL_DISK.read(join(root, f));
    if (text === undefined) {
      throw new Error(`${f} is not readable: its readers are unknown`);
    }
    return text;
  };
  /** @type {Map<string, string>} */ const texts = new Map();
  /** @type {Map<string, import('./read-graph.mjs').Package>} */ const packages = new Map();
  for (const file of files) {
    if (CODE.test(file) && !file.startsWith(PLANTED)) {
      texts.set(file, read(file));
    }
    if (MANIFEST.test(file)) {
      const { name, exports } = manifestOf(read(file));
      packages.set(name, { folder: file.slice(0, -'/package.json'.length), exports });
    }
  }
  return { root, files, graph: readGraph({ texts, packages }), text: (f) => texts.get(f) ?? '' };
};
