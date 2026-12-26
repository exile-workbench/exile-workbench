// Who reads a file without importing it (ADR-0008): a fixture opened by path, a script a test spawns, a
// folder a build copies. vitest's import graph sees none of them, so this one reads the paths written in the repo's sources.
// Exports isTest, readGraph, isTypesOnly, treeScanners, reach.
import { posix } from 'node:path';

/**
 * `texts`: each code file by its repo path. `packages`: a workspace package's name to its folder and its exports.
 * @typedef {{ readonly folder: string, readonly exports: ReadonlyMap<string, string> }} Package
 * @typedef {{ readonly texts: ReadonlyMap<string, string>, readonly packages: ReadonlyMap<string, Package> }} Repo
 */
/** What one written path is found by, and what else a file's path must hold (a template's part after its last hole). @typedef {{ readonly key: string, readonly tail: string }} Written */
/** @typedef {{ readonly reader: string, readonly tail: string }} Read */
/** `typed`: the files some source imports for their types alone. @typedef {{ readonly importers: ReadonlyMap<string, ReadonlySet<string>>, readonly typed: ReadonlySet<string>, readonly reads: ReadonlyMap<string, readonly Read[]> }} ReadGraph */
/** `read`: some step was a read. `by`: the file one step before, itself at the start. @typedef {{ readonly file: string, readonly read: boolean, readonly by: string }} Reached */

/** @param {string} file */
export const isTest = (file) => file.endsWith('.test.ts');

// A whole comment line: a path named in prose is no read.
const COMMENT_LINES = /^[ \t]*(?:\/\/|\/?\*).*$/gmu;
// An erased import: tsc follows it, no test runs what it names.
const TYPE_IMPORTS = /\b(?:import|export)\s+type\b[^;'"]*(['"])([^'"\n]+)\1/gu;
const IMPORTS = /(?:\bfrom|\bimport|@import)\s*(?:\(\s*)?(['"])([^'"\n]+)\1/gu;
const LITERALS = /(['"])((?:(?!\1)[^\\\n]|\\.)*)\1|`((?:[^`\\]|\\.)*)`/gsu;
const HOLES = /\$\{([^}]*)\}/gu;
const PATH_TEXT = /^[\w.@*/-]+$/u;
const DOTS = /^\.{1,2}(?:\/\.{1,2})*$/u;
const RELATIVE = /^\.{1,2}(?:\/|$)/u;
const HAS_EXTENSION = /[^/.*]\.[a-z][a-z\d]{1,7}$/iu;
// A call that lists or copies a folder: only beside one is a bare `..` the folder read, else it is a step to a longer path.
const LISTS =
  /\b(?:readdir(?:Sync)?|opendir(?:Sync)?|glob(?:Sync)?|cp(?:Sync)?|readDirectory)\(|'ls-files'/u;
// Folders at the repo's root that hold no workspace: the one name is a path to them.
const ROOT_FOLDERS = Object.freeze(['native', 'patches', 'vendor']);
// Names many folders hold: alone they point at no file.
const COMMON_NAMES = Object.freeze([
  'package.json',
  'tsconfig.json',
  'index.ts',
  'main.ts',
  'readme.md',
  'index.html',
]);
const HUB_ALIAS = '@hub/';
const HUB_SRC = 'apps/daemon/hub/src/';

/** Windows compares names without case. @param {string} path */
const keyOf = (path) => path.replaceAll('\\', '/').toLowerCase();

/** `apps/daemon/src/x.ts` -> `apps/daemon`, `scripts/x.mjs` -> `scripts`. @param {string} file */
const areaOf = (file) => {
  const [top = '', name = ''] = keyOf(file).split('/');
  return ['apps', 'packages', 'tools'].includes(top) ? `${top}/${name}` : top;
};

/** The repo path an import names, undefined for a package outside the repo. @param {Repo} repo @param {string} from @param {string} specifier */
const importTarget = (repo, from, specifier) => {
  const [bare = ''] = specifier.split('?');
  if (bare.startsWith('.')) {
    return posix.join(posix.dirname(from), bare);
  }
  if (bare.startsWith(HUB_ALIAS)) {
    return HUB_SRC + bare.slice(HUB_ALIAS.length);
  }
  const [scope = '', name = '', ...rest] = bare.split('/');
  const held = repo.packages.get(`${scope}/${name}`);
  const target = held?.exports.get(rest.length === 0 ? '.' : `./${rest.join('/')}`);
  return held === undefined || target === undefined ? undefined : posix.join(held.folder, target);
};

/**
 * The paths a source writes: each literal, and each run of literals between commas (`join(root, 'patches', 'apt')`). A
 * template's hole is a `*`, and what is written inside the hole counts too.
 * @param {string} source @returns {readonly string[]}
 */
const writtenPaths = (source) => {
  /** @type {string[]} */ const inHoles = [];
  /** @type {string[][]} */ const runs = [];
  let end = -1;
  for (const match of source.matchAll(LITERALS)) {
    const text = match[2] ?? match[3] ?? '';
    if (match[3] !== undefined) {
      inHoles.push(...[...text.matchAll(HOLES)].flatMap((hole) => writtenPaths(hole[1] ?? '')));
    }
    const follows = end >= 0 && /^\s*,\s*$/u.test(source.slice(end, match.index));
    end = match.index + match[0].length;
    // A `#/pointer` after a file's name points into it.
    const [path = ''] = text.replaceAll(HOLES, '*').replace(/^\*\//u, '').split('#');
    if (!follows) {
      runs.push([]);
    }
    if (PATH_TEXT.test(path)) {
      runs.at(-1)?.push(path);
    }
  }
  const joined = runs.flatMap((run) => [run.join('/'), ...run.filter((p) => !DOTS.test(p))]);
  const paths = [...new Set(joined)].map((p) => p.replaceAll(/\/{2,}/gu, '/').replace(/\/$/u, ''));
  return [...inHoles, ...paths].filter(
    (p) => p.includes('/') || DOTS.test(p) || HAS_EXTENSION.test(p) || ROOT_FOLDERS.includes(p),
  );
};

/**
 * What one written path is found by: `=<path>` from the repo's root (`=` alone is the root), `<area>~<end>` for a path joined
 * onto a folder a variable holds.
 * @param {string} file @param {string} path @param {boolean} lists @returns {readonly Written[]}
 */
const keysOfPath = (file, path, lists) => {
  const hole = path.indexOf('*');
  const tail = hole < 0 ? '' : path.slice(path.lastIndexOf('*') + 1);
  const head = hole < 0 ? path : path.slice(0, Math.max(0, path.lastIndexOf('/', hole)));
  if (head === '') {
    const end = tail.replace(/^\//u, '');
    return HAS_EXTENSION.test(end) || end.includes('/') ? keysOfPath(file, end, lists) : [];
  }
  const relative = RELATIVE.test(head);
  const whole = posix
    .normalize(relative ? posix.join(posix.dirname(file), head) : head)
    .replace(/\/$/u, '');
  // `..` alone: a step to a longer path, but for a folder below the root taken from the source's own, which a scanner is handed.
  const isFolder = head === '.' || (head.startsWith('./') && whole !== '.');
  const isStep = DOTS.test(head) && !isFolder && !lists;
  return [
    ...(whole.startsWith('..') || isStep
      ? []
      : [{ key: `=${whole === '.' ? '' : keyOf(whole)}`, tail: keyOf(tail) }]),
    ...(relative ? [] : [{ key: `${areaOf(file)}~${keyOf(head)}`, tail: keyOf(tail) }]),
  ];
};

// What a source joins onto its own folder, written so: `join(import.meta.dirname, 'x')`, `new URL('x', import.meta.url)`.
const OWN_FOLDER = /\bimport\.meta\.dirname\s*,(?=\s*['"`])/gu;
const OWN_URL = /\bnew URL\(\s*(['"])(?!\.\/|\/|\.\1)([^'"\n:]+)\1\s*,\s*import\.meta\.url/gu;

/** @param {string} source */
const anchored = (source) =>
  source.replaceAll(OWN_FOLDER, "'.',").replaceAll(OWN_URL, "'./$2', import.meta.url");

/** @param {Repo} repo @param {string} file @param {string} source its text without comments and imports @returns {readonly Written[]} */
const readsOf = (repo, file, source) => {
  const lists = LISTS.test(source);
  const own = lists && source.includes('import.meta.dirname') ? ['.'] : [];
  return [...own, ...writtenPaths(anchored(source))].flatMap((path) => {
    if (!path.startsWith('@')) {
      return keysOfPath(file, path, lists);
    }
    const target = importTarget(repo, file, path);
    return target === undefined ? [] : [{ key: `=${keyOf(target)}`, tail: '' }];
  });
};

/** @param {Repo} repo @returns {ReadGraph} */
export const readGraph = (repo) => {
  /** @type {Map<string, Set<string>>} */ const importers = new Map();
  /** @type {Map<string, Read[]>} */ const reads = new Map();
  /** @type {Set<string>} */ const typed = new Set();
  for (const [file, text] of repo.texts) {
    const code = text.replaceAll(COMMENT_LINES, '');
    for (const match of code.matchAll(TYPE_IMPORTS)) {
      typed.add(keyOf(importTarget(repo, file, match[2] ?? '') ?? ''));
    }
    const source = code.replaceAll(TYPE_IMPORTS, '');
    for (const match of source.matchAll(IMPORTS)) {
      const target = importTarget(repo, file, match[2] ?? '');
      if (target !== undefined) {
        const key = keyOf(target);
        importers.set(key, (importers.get(key) ?? new Set()).add(file));
      }
    }
    for (const { key, tail } of readsOf(repo, file, source.replaceAll(IMPORTS, ''))) {
      const held = reads.get(key) ?? [];
      held.push({ reader: file, tail });
      reads.set(key, held);
    }
  }
  return { importers, typed, reads };
};

/** Whether sources import `file` for its types: `tsc` checks such a change, no test sees it. @param {ReadGraph} graph @param {string} file */
export const isTypesOnly = (graph, file) => graph.typed.has(keyOf(file));

/** The tests that list folders from the repo's root down: any file is theirs. @param {ReadGraph} graph @returns {string[]} */
export const treeScanners = (graph) =>
  (graph.reads.get('=') ?? []).map(({ reader }) => reader).filter(isTest);

/** Every key `file` answers to: its path, each folder above it, and the end of each, one name alone only when it is uncommon. @param {string} file */
const keysOf = (file) => {
  const parts = keyOf(file).split('/');
  const area = areaOf(file);
  return parts.flatMap((_, i) => {
    const whole = parts.slice(0, i + 1);
    const isFile = whole.length === parts.length;
    const ends = whole
      .map((_part, from) => whole.slice(from))
      .filter((end) => end.length > 1 || (isFile && !COMMON_NAMES.includes(end[0] ?? '')));
    return [`=${whole.join('/')}`, ...ends.map((end) => `${area}~${end.join('/')}`)];
  });
};

/** The files that write the path of `file` or of a folder above it. @param {ReadGraph} graph @param {string} file */
const readersOf = (graph, file) => {
  const path = keyOf(file);
  const holds = (/** @type {string} */ tail) =>
    tail === '' || path.endsWith(tail) || path.includes(`${tail}/`);
  return new Set(
    keysOf(file).flatMap((key) =>
      (graph.reads.get(key) ?? []).flatMap(({ reader, tail }) => (holds(tail) ? [reader] : [])),
    ),
  );
};

/** @typedef {(next: string, file: string, isRead: boolean) => boolean} Keep whether the step from `file` to its reader or importer `next` is taken */

/** The files one step on from `at`. @param {ReadGraph} graph @param {Reached} at @param {Keep} keep @returns {readonly Reached[]} */
const stepsFrom = (graph, at, keep) => {
  // A test is an end, but for one the walk starts at.
  if (isTest(at.file) && at.by !== at.file) {
    return [];
  }
  const importers = [...(graph.importers.get(keyOf(at.file)) ?? [])]
    .filter((file) => keep(file, at.file, false))
    .map((file) => ({ file, read: at.read, by: at.file }));
  const readers = [...readersOf(graph, at.file)]
    .filter((file) => file !== at.file && keep(file, at.file, true))
    .map((file) => ({ file, read: true, by: at.file }));
  return [...importers, ...readers];
};

/**
 * Every file reached from `from` against the arrows: importers and readers, theirs too.
 * @param {ReadGraph} graph @param {readonly string[]} from @param {Keep} [keep] @returns {ReadonlyMap<string, Reached>}
 */
export const reach = (graph, from, keep = () => true) => {
  /** @type {Map<string, Reached>} */ const seen = new Map();
  /** @type {Reached[]} */ const queue = from.map((file) => ({ file, read: false, by: file }));
  // An array hands over what is pushed while it is walked. A file reached by imports alone is walked again once a read reaches it.
  for (const at of queue) {
    const before = seen.get(at.file);
    if (before === undefined || (at.read && !before.read)) {
      seen.set(at.file, at);
      queue.push(...stepsFrom(graph, at, keep));
    }
  }
  return seen;
};
