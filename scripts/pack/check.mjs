// The package check (S38 R5, R6): every staged file, binaries included, is read for a private module's file, a build leftover, a data or secret file, a local path and the user's own values. A finding names the file and the kind, never the value. Exports ownerValues, privateHashes, comparandsOf, checkPackage, staleParts.
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { embeddedRevision } from '../../apps/overlay/build/start-check.mjs';
import { isRecord, readRecord } from './json.mjs';
import { filesUnder, topLevelAllowed } from './layout.mjs';

/** Every part that embeds the commit it was built from. */
const STAMPED = Object.freeze([
  'daemon/daemon.mjs',
  'resources/app/dist/main.js',
  'resources/app/dist/boot.js',
]);

/**
 * R2: a part of another commit never ships (a --skip-build run, or an edit during the build): one line for each.
 * @param {string} dir @param {string} revision
 */
export const staleParts = (dir, revision) =>
  STAMPED.flatMap((file) => {
    const built = embeddedRevision(readFileSync(join(dir, file), 'utf8'));
    return built === revision
      ? []
      : [`${file} was built from ${built ?? 'no commit'}, the checkout is ${revision}`];
  });

/** @typedef {{ readonly kind: string, readonly value: string }} Needle */
/** @typedef {{ readonly file: string, readonly kind: string }} Finding */

/** Files that never ship, by name; `dependency` = also refused inside node_modules. */
const REFUSED_NAMES = Object.freeze([
  { kind: 'a source map', name: /\.map$/iu, dependency: true },
  { kind: 'a build record', name: /^build-inputs\.json$/iu, dependency: true },
  { kind: 'a log', name: /\.log(?:\.\w+)?$/iu, dependency: true },
  {
    kind: 'a test file',
    name: /\.(?:test|spec|testing|testkit)\.[cm]?[jt]sx?$/iu,
    dependency: false,
  },
  {
    kind: 'a database',
    name: /\.(?:db|sqlite3?|duckdb)(?:[.-](?:wal|shm|journal))?$/iu,
    dependency: true,
  },
  { kind: 'an archive file', name: /\.(?:jsonl|parquet)(?:\.\w+)?$/iu, dependency: true },
  {
    kind: 'a settings file',
    name: /^(?:settings|local-modules|overlay-game)\.json$/iu,
    dependency: true,
  },
  {
    kind: 'a secret file',
    name: /^(?:daemon-token|service-token|poesessid\b.*|\.env.*|.*\.(?:pem|pfx|p12|key|dpapi))$/iu,
    dependency: true,
  },
]);

/** A source map written into the file itself: it carries the sources and their paths in base64, which no search below reads. */
const INLINE_MAP = /sourcemappingurl=data:/u;
/** Node and Electron hold those words in their own code: only a file a bundler writes is read for them. */
const BUNDLED_TEXT = /\.(?:[cm]?js|css|html)$/iu;

/** A bundler's comment naming a file of the private folder; a dependency's own `private/` folder is no such thing. */
const PRIVATE_COMMENT = /^\/\/(?!.*node_modules).*[ /]private\/\S*\.[cm]?[jt]s\b/mu;

/** @param {unknown} value @returns {string[]} */
const texts = (value) =>
  (Array.isArray(value) ? value : [value]).flatMap((/** @type {unknown} */ item) =>
    typeof item === 'string' && item !== '' ? [item] : [],
  );

/** A path as source, JSON and URLs spell it, percent-encoded whole or between its slashes. @param {Needle} needle @returns {Needle[]} */
const spellings = ({ kind, value }) => {
  const plain = value.replaceAll('/', '\\').replace(/\\$/u, '');
  const slashed = plain.replaceAll('\\', '/');
  const all = [plain, plain.replaceAll('\\', '\\\\'), slashed].concat(
    [plain, slashed].flatMap((path) => [encodeURI(path), encodeURIComponent(path)]),
  );
  return [...new Set(all)].map((spelled) => ({ kind, value: spelled }));
};

/**
 * The user's values that must never ship, from their settings.json alone; null when there is none to compare with.
 * @param {string} dataDir
 * @returns {readonly Needle[] | null}
 */
export const ownerValues = (dataDir) => {
  const path = join(dataDir, 'settings.json');
  if (!existsSync(path)) {
    return null;
  }
  const settings = readRecord(path);
  /** @param {string} section @param {string} key */
  const read = (section, key) => {
    const value = settings[section];
    return texts(isRecord(value) ? value[key] : undefined);
  };
  return [
    ...read('trade', 'contact').map((value) => ({ kind: "the user's contact", value })),
    ...read('trade', 'ownAccounts')
      .flatMap((name) => [name, name.replace('#', '-')])
      .map((value) => ({ kind: "the user's account", value })),
    ...read('backup', 'dir').flatMap((value) =>
      spellings({ kind: "the user's backup folder", value }),
    ),
    ...read('agent', 'pob2Settings').flatMap((value) =>
      spellings({ kind: "the user's PoB settings path", value }),
    ),
  ];
};

// Bytes compared as latin1, lower-cased on both sides; a Windows binary may hold its strings as UTF-16.
/** @param {Buffer} bytes */
const comparable = (bytes) => bytes.toString('latin1').toLowerCase();

/** @param {Needle} needle */
const encoded = ({ kind, value }) => ({
  kind,
  forms: [Buffer.from(value, 'utf8'), Buffer.from(value, 'utf16le')].map(comparable),
});

/** @param {Buffer} bytes */
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

/** The content hashes of every file under `<root>/private`, null when this checkout has none. @param {string} root @returns {ReadonlySet<string> | null} */
export const privateHashes = (root) => {
  const dir = join(root, 'private');
  if (!existsSync(dir)) {
    return null;
  }
  const own = filesUnder(dir).filter((file) => !/(?:^|\/)(?:\.git|node_modules)\//u.test(file));
  return new Set(
    own
      .map((file) => readFileSync(join(dir, file)))
      .filter((bytes) => bytes.length > 0)
      .map(sha256),
  );
};

/**
 * R6: what the package is compared with on this PC, and in words what is not here to compare with.
 * @param {{ readonly ownerData: string, readonly checkouts: readonly string[] }} from `checkouts`: this one, and for a worktree the main one, where private/ stands
 */
export const comparandsOf = ({ ownerData, checkouts }) => {
  const values = ownerValues(ownerData) ?? [];
  const found = checkouts.map(privateHashes).filter((held) => held !== null);
  const hashes = new Set(found.flatMap((held) => [...held]));
  return {
    values,
    hashes,
    // Private modules stand on the user's PC alone: there their values are missing by a mistake.
    refusal:
      found.length > 0 && values.length === 0
        ? `private/ is here, but ${ownerData} holds no settings.json with any of your own values to compare with. To pack without: --skip-owner-values`
        : null,
    skipped: [
      ...(values.length === 0
        ? [`your own values: ${ownerData} holds no settings.json with any`]
        : []),
      ...(hashes.size === 0
        ? ['private modules: no checkout of this repository has a private/ folder']
        : []),
    ],
  };
};

/** @param {string} file @returns {string[]} */
const nameKinds = (file) => {
  const parts = file.toLowerCase().split('/');
  const name = parts.at(-1) ?? '';
  const inDependency = parts.includes('node_modules');
  return [
    ...REFUSED_NAMES.filter(
      (rule) => rule.name.test(name) && (rule.dependency || !inDependency),
    ).map((rule) => rule.kind),
    ...(parts.includes('.git') ? ['a git folder'] : []),
    ...(!inDependency && parts.includes('private') ? ['a file of the private modules'] : []),
    ...(topLevelAllowed(file) ? [] : ['a name outside the layout']),
  ];
};

/**
 * @param {{ readonly dir: string, readonly paths: readonly Needle[], readonly values: readonly Needle[], readonly hashes: ReadonlySet<string> | null }} input
 * `paths`: local folders, searched in every spelling; `values`: searched as they are
 * @returns {Finding[]}
 */
export const checkPackage = ({ dir, paths, values, hashes }) => {
  const needles = [...paths.flatMap(spellings), ...values].map(encoded);
  return filesUnder(dir).flatMap((file) => {
    const bytes = readFileSync(join(dir, file));
    const text = comparable(bytes);
    const kinds = new Set([
      ...nameKinds(file),
      ...needles
        .filter(({ forms }) => forms.some((form) => text.includes(form)))
        .map(({ kind }) => kind),
      ...(hashes?.has(sha256(bytes)) === true ? ['a file of the private modules'] : []),
      ...(BUNDLED_TEXT.test(file) && INLINE_MAP.test(text) ? ['a source map'] : []),
      ...(/\.[cm]?js$/iu.test(file) && PRIVATE_COMMENT.test(text)
        ? ['a module of the private modules']
        : []),
    ]);
    return [...kinds].map((kind) => ({ file, kind }));
  });
};
