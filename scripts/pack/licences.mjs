// The third-party licence texts of the package (S38 R7, AC13): the vendored upstreams, Node, every npm package a bundle or an addon can hold and every crate of ew-backup.exe. A package with neither a licence text nor a licence id is refused. Exports STARTS, EXTENSION_START, npmClosure, crates, vendorLicence, licenceOf, bundledPackages, writeLicences.
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, posix } from 'node:path';
import { isRecord, parseRecord, readRecord } from './json.mjs';
import { byCodeUnit } from './layout.mjs';

/** @typedef {{ readonly name: string, readonly version: string, readonly dir: string, readonly licence: string | null }} Package */

const LICENCE_FILE = /^(?:licen[cs]e|copying|notice|unlicense)(?:[.-].*)?$/iu;
const OWN = '@exile-workbench/';

/** What each app bundles beyond its manifest's dependencies: packages its build takes from devDependencies. */
export const STARTS = Object.freeze([
  Object.freeze({ dir: 'apps/daemon', bundled: Object.freeze([]) }),
  Object.freeze({ dir: 'apps/daemon/hub', bundled: Object.freeze(['tailwindcss']) }),
  Object.freeze({
    dir: 'apps/overlay',
    bundled: Object.freeze(['@wokwi/bmp-ts', 'comlink', 'ini', 'tailwindcss-v4']),
  }),
]);

/** The browser extension, no part of the installer: WXT puts its own runtime into it and none of its build tooling. */
export const EXTENSION_START = Object.freeze({
  dir: 'apps/browser-ext',
  bundled: Object.freeze([]),
  alone: Object.freeze(['wxt/package.json', '@wxt-dev/browser/package.json']),
});

/** @typedef {{ readonly dir: string, readonly bundled: readonly string[], readonly alone?: readonly string[] }} Start */

/** @param {unknown} value */
const keysOf = (value) => (isRecord(value) ? Object.keys(value) : []);

/** The nearest node_modules/<name> at or above `from`: with pnpm a package's dependencies sit beside its real folder. @param {string} from @param {string} name */
const findPackage = (from, name) => {
  for (let dir = from; dirname(dir) !== dir; dir = dirname(dir)) {
    const found = join(dir, 'node_modules', name);
    if (existsSync(join(found, 'package.json'))) {
      return realpathSync(found);
    }
  }
  return null;
};

/** @param {Record<string, unknown>} manifest */
const licenceId = (manifest) => {
  const { license } = manifest;
  return typeof license === 'string' && license !== '' ? license : null;
};

/** @param {string} dir @returns {Package} */
const packageAt = (dir) => {
  const manifest = readRecord(join(dir, 'package.json'));
  return {
    name: String(manifest['name']),
    version: String(manifest['version']),
    dir,
    licence: licenceId(manifest),
  };
};

/** @param {string} from @param {string} name @param {string} by */
const needed = (from, name, by) => {
  const at = findPackage(from, name);
  if (at === null) {
    throw new Error(`${by} needs ${name}, which is not installed`);
  }
  return at;
};

/**
 * Every npm package reachable from the apps' dependencies, our own packages walked through and left out. A start's
 * `alone` packages, named by their manifests, stand without their dependencies.
 * @param {string} root
 * @param {readonly Start[]} [starts]
 * @returns {Package[]}
 */
export const npmClosure = (root, starts = STARTS) => {
  /** @type {Map<string, Package>} */ const found = new Map();
  /** @type {Set<string>} */ const seen = new Set();
  /** @type {Start[]} */
  const queue = starts.map((start) => ({ ...start, dir: join(root, start.dir) }));
  for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
    const { dir, bundled, alone = [] } = next;
    if (seen.has(dir)) {
      continue;
    }
    seen.add(dir);
    const manifest = readRecord(join(dir, 'package.json'));
    const name = String(manifest['name']);
    if (!name.startsWith(OWN)) {
      const pack = packageAt(dir);
      found.set(`${name}@${pack.version}`, pack);
    }
    let from = dir;
    for (const manifestPath of alone) {
      const single = posix.dirname(manifestPath);
      // Each is looked for beside the one before it too: pnpm keeps a package's own dependencies there.
      from = needed(from, single, name);
      const pack = packageAt(from);
      found.set(`${single}@${pack.version}`, pack);
    }
    for (const dependency of [...keysOf(manifest['dependencies']), ...bundled]) {
      queue.push({ dir: needed(dir, dependency, name), bundled: Object.freeze([]) });
    }
    // An optional one for another platform is simply absent.
    for (const optional of keysOf(manifest['optionalDependencies'])) {
      const at = findPackage(dir, optional);
      if (at !== null) {
        queue.push({ dir: at, bundled: Object.freeze([]) });
      }
    }
  }
  return [...found.values()];
};

/** The packages a bundle names in its bundler's comments (`// node_modules/.pnpm/<store>/node_modules/<name>/...`). @param {string} text @returns {string[]} */
export const bundledPackages = (text) => [
  ...new Set(
    [
      ...text.matchAll(
        /^\/\/ ?(?:#region )?\S*node_modules\/\.pnpm\/[^/\n]+\/node_modules\/((?:@[^/\n]+\/)?[^/\n]+)\//gmu,
      ),
    ].map((match) => match[1] ?? ''),
  ),
];

/** The licence texts in a package's own folder, its id when it ships none; neither is refused. @param {Package} pack */
export const licenceOf = ({ name, version, dir, licence }) => {
  const files = readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && LICENCE_FILE.test(entry.name))
    .map((entry) => entry.name)
    .sort(byCodeUnit);
  if (files.length === 0 && licence === null) {
    throw new Error(`${name}@${version} names no licence and ships no licence file (${dir})`);
  }
  const body =
    files.length === 0
      ? `The package ships no licence file. Its manifest says: ${licence ?? ''}`
      : files.map((file) => readFileSync(join(dir, file), 'utf8').trim()).join('\n\n');
  return `${name} ${version} (${licence ?? 'see below'})\n\n${body}\n`;
};

/** @param {readonly Package[]} packs */
const joined = (packs) =>
  packs
    .toSorted((a, b) => byCodeUnit(a.name, b.name))
    .map(licenceOf)
    .join(`\n${'-'.repeat(80)}\n\n`);

/** The crates linked into ew-backup.exe, our own left out. @param {string} root @param {string} cargo @returns {Package[]} */
export const crates = (root, cargo) => {
  const run = spawnSync(
    cargo,
    [
      'metadata',
      '--format-version=1',
      '--locked',
      '--filter-platform=x86_64-pc-windows-msvc',
      '--manifest-path',
      join(root, 'native', 'Cargo.toml'),
    ],
    { encoding: 'utf8', windowsHide: true, timeout: 120_000, maxBuffer: 64 * 1024 * 1024 },
  );
  if (run.status !== 0) {
    throw new Error(`cargo metadata failed: ${run.error?.message ?? run.stderr.trim()}`);
  }
  const { packages } = parseRecord(run.stdout);
  return (Array.isArray(packages) ? packages : [])
    .filter(isRecord)
    .filter((crate) => crate['source'] !== null)
    .map((crate) => ({
      name: String(crate['name']),
      version: String(crate['version']),
      dir: dirname(String(crate['manifest_path'])),
      licence: licenceId(crate),
    }));
};

/** @param {string} dir */
const licenceText = (dir) => {
  const file = readdirSync(dir).find((entry) => LICENCE_FILE.test(entry));
  if (file === undefined) {
    throw new Error(`${dir} holds no licence file`);
  }
  return readFileSync(join(dir, file), 'utf8');
};

const MIT_GRANT = 'Permission is hereby granted, free of charge';

/** A submodule's licence as its own file gives it; another text than MIT's is refused, for someone to read it. @param {string} root @param {string} name */
export const vendorLicence = (root, name) => {
  const dir = join(root, 'vendor', name);
  if (!licenceText(dir).includes(MIT_GRANT)) {
    throw new Error(`${dir}: its licence is no longer MIT, read it`);
  }
  return 'MIT';
};

/** @param {string} root */
const vendorTexts = (root) =>
  [
    { name: 'apt.txt', from: ['vendor', 'apt'] },
    { name: 'ee2.txt', from: ['vendor', 'ee2'] },
    { name: 'pob1.txt', from: ['vendor', 'pob1'] },
    { name: 'pob2.txt', from: ['vendor', 'pob2'] },
    { name: 'node.txt', from: ['tools', 'node'] },
  ].map(({ name, from }) => ({ name, text: licenceText(join(root, ...from)) }));

/** Texts no installed package carries: Velopack's (its tag 1.2.0), libuiohook's two (its repository) and Exo 2's (Google Fonts). @param {string} root */
const keptTexts = (root) =>
  ['velopack.txt', 'lgpl-3.0.txt', 'gpl-3.0.txt', 'exo2.txt'].map((name) => ({
    name,
    text: readFileSync(join(root, 'scripts', 'pack', 'texts', name), 'utf8'),
  }));

/**
 * Writes `licenses\` into the stage. A bundle that names a package the list lacks is refused: the list is then wrong.
 * @param {{ readonly root: string, readonly out: string, readonly cargo: string, readonly bundles: readonly string[] }} job
 */
export const writeLicences = ({ root, out, cargo, bundles }) => {
  const npm = npmClosure(root);
  const names = new Set(npm.map((pack) => pack.name));
  const missing = bundles
    .flatMap((path) => bundledPackages(readFileSync(path, 'utf8')))
    .filter((name) => !names.has(name));
  if (missing.length > 0) {
    throw new Error(`no licence listed for ${[...new Set(missing)].join(', ')}`);
  }
  const dir = join(out, 'licenses');
  mkdirSync(dir, { recursive: true });
  for (const { name, text } of [
    ...vendorTexts(root),
    ...keptTexts(root),
    { name: 'npm-packages.txt', text: joined(npm) },
    { name: 'rust-crates.txt', text: joined(crates(root, cargo)) },
    // R26: our own licence and the list of the parts, both the repository's files.
    ...['LICENSE', 'THIRD_PARTY.md'].map((name) => ({
      name,
      text: readFileSync(join(root, name), 'utf8'),
    })),
  ]) {
    writeFileSync(join(dir, name), text);
  }
};
