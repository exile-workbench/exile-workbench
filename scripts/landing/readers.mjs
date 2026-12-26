// What a change reaches that no import shows (ADR-0008): the readers of a path, of a patch and of each
// built program, and the tests that read the whole tree. Exports BUILDS, isCorePatch, once,
// importingTests, namingTests, builtDaemonTests, patchReaders, changeReaders, treeReaders, fullRunReason.
import { runAllTrigger } from '../../packages/config/testing/budget-reporter.ts';
import { EE2_OVERLAY_ONLY_PATCHES } from '../../packages/game-data/build/ee2-patches.ts';
import { isInput, recordOf } from '../build-inputs.mjs';
import { isTest, isTypesOnly, reach, treeScanners } from './read-graph.mjs';
import { MANIFEST } from './repo.mjs';

/** @typedef {import('./repo.mjs').LoadedRepo} LoadedRepo */
/** A test file and why it was picked. @typedef {{ readonly f: string, readonly why: string }} Picked */
/**
 * `program`: the build's script. `packages`: what it builds. `also`: folders it copies from outside them. `users`: the files
 * that start or read the built program.
 * @typedef {{ readonly name: string, readonly program: string, readonly packages: readonly string[], readonly also: readonly string[], readonly users: (repo: LoadedRepo) => readonly string[] }} Build
 */

const FITNESS = 'packages/config/fitness/';
const EXTENSION = 'apps/browser-ext/';
/** WxtVitest loads it, and all it imports, for each project of the extension's tests (vitest.config.ts). */
const EXTENSION_CONFIG = `${EXTENSION}wxt.config.ts`;
const OVERLAY_APP = 'apps/overlay/test/e2e/overlay-app.ts';
const PATCHED_TREE = 'apps/overlay/test/harness/patched-tree.ts';
const PATCH = /^patches\/(apt|ee2)\/([^/]+\.patch)$/u;
/** The module that builds each vendor's core for the daemon, patches and all (S6 R14, S23 R4). */
const CORES = Object.freeze({
  apt: 'packages/game-data/build/ensure-apt-bundle.ts',
  ee2: 'packages/game-data/build/ensure-bundle.ts',
});
// A daemon run from its sources, in a child process too, reads both cores.
const DAEMON_FROM_SOURCES = /\brunMain\(/u;
const DAEMON_DIST_CALL = /\btestDaemonDist\(\)/u;
// Where the call is defined and where the bundle is made.
const DAEMON_DIST_HOME = 'packages/config/testing/';

/** @param {LoadedRepo} repo */
const daemonBundleUsers = (repo) =>
  repo.files.filter((f) => !f.startsWith(DAEMON_DIST_HOME) && DAEMON_DIST_CALL.test(repo.text(f)));

/** The programs tests run built: a child process bundles each, so its sources are in no test's graph. @type {readonly Build[]} */
export const BUILDS = Object.freeze([
  {
    name: 'the built overlay',
    program: 'apps/overlay/build/build-overlay.mjs',
    packages: ['apps/overlay'],
    also: [],
    users: () => [OVERLAY_APP],
  },
  {
    name: 'the built daemon',
    program: 'apps/daemon/tsdown.config.ts',
    packages: ['apps/daemon'],
    also: ['docs/grading'],
    users: daemonBundleUsers,
  },
  {
    name: 'the built extension',
    program: EXTENSION_CONFIG,
    packages: ['apps/browser-ext'],
    also: [],
    users: (repo) =>
      repo.files.filter((f) => f.startsWith(EXTENSION) && f.endsWith('.e2e.test.ts')),
  },
]);

/** The tests that import one of `files`, however far, and those among them. @param {LoadedRepo} repo @param {readonly string[]} files */
export const importingTests = (repo, files) =>
  [...reach(repo.graph, files, (_next, _file, isRead) => !isRead).keys()].filter(isTest);

/** The tests that write `file`'s path, or a folder above it, themselves. @param {LoadedRepo} repo @param {string} file */
export const namingTests = (repo, file) =>
  [...reach(repo.graph, [file], (_next, from) => from === file).keys()].filter(isTest);

/** The tests that run the built daemon. @param {LoadedRepo} repo */
export const builtDaemonTests = (repo) => importingTests(repo, daemonBundleUsers(repo));

/** A patch test applies one vendor's patches, named in its own text; one that names none is held to read both. @param {LoadedRepo} repo @param {string} vendor */
const patchedTreeTests = (repo, vendor) =>
  importingTests(repo, [PATCHED_TREE]).filter((f) => {
    const calls = /\b(?:applyPatches|applyOnto|patchNames)\([^)]*'(apt|ee2)'/gu;
    const named = [...repo.text(f).matchAll(calls)].map((match) => match[1]);
    return named.length === 0 || named.includes(vendor);
  });

/** Whether a changed path is a patch in one of the daemon's cores: then the daemon and its budgets are affected. @param {string} file */
export const isCorePatch = (file) => {
  const [, vendor, name = ''] = PATCH.exec(file) ?? [];
  return vendor === 'apt' || (vendor === 'ee2' && !Object.hasOwn(EE2_OVERLAY_ONLY_PATCHES, name));
};

/**
 * The tests one patch reaches: the patch tests of its vendor, the built overlay's, those naming patches/ themselves, and for a
 * patch in a daemon core the tests of that core and of the built daemon.
 * @param {LoadedRepo} repo @param {string} patch @returns {readonly Picked[]}
 */
const readersOfPatch = (repo, patch) => {
  const vendor = PATCH.exec(patch)?.[1];
  if (vendor !== 'apt' && vendor !== 'ee2') {
    return [];
  }
  const daemons = repo.files.filter(
    (f) => f.startsWith('apps/daemon/test/') && DAEMON_FROM_SOURCES.test(repo.text(f)),
  );
  const core = isCorePatch(patch) ? [CORES[vendor], ...daemonBundleUsers(repo), ...daemons] : [];
  return [
    ...patchedTreeTests(repo, vendor),
    ...importingTests(repo, [OVERLAY_APP, ...core]),
    ...namingTests(repo, patch),
  ].map((f) => ({ f, why: `reads patches/${vendor}/` }));
};

/** One entry a test, its first reason kept. @param {readonly Picked[]} picked @returns {readonly Picked[]} */
export const once = (picked) => {
  /** @type {Map<string, Picked>} */ const byFile = new Map();
  for (const p of picked) {
    byFile.set(p.f, byFile.get(p.f) ?? p);
  }
  return [...byFile.values()];
};

/** @param {LoadedRepo} repo @param {readonly string[]} touched @returns {readonly Picked[]} */
export const patchReaders = (repo, touched) =>
  once(touched.flatMap((file) => readersOfPatch(repo, file)));

/** @param {string} file */
const isPatch = (file) => PATCH.test(file);

/**
 * The harness, the lint rules and the gate name folders all over the repo to judge them, never to read one file for a test: a
 * path written there leads nowhere. The scripts themselves are what the harness starts, so theirs does.
 * @param {string} next @param {string} from
 */
const isJudge = (next, from) =>
  /^(?:packages\/config\/|scripts\/landing\/|scripts\/gate\.mjs$|vitest\.config\.ts$|eslint\.config\.js$)/u.test(
    next,
  ) &&
  !isTest(next) &&
  !from.startsWith('scripts/');

/** Every file the changed ones reach, patches left out. A walk stops at a build's program. @param {LoadedRepo} repo @param {readonly string[]} touched */
const walk = (repo, touched) =>
  reach(
    repo.graph,
    touched.filter((f) => !isPatch(f)),
    (next, from, isRead) =>
      !(isRead && isJudge(next, from)) &&
      (touched.includes(from) || !BUILDS.some(({ program }) => program === from)),
  );

/** Whether a build reads a file, by its own record's rule (S16 R47): the unknown counts. @param {LoadedRepo} repo @param {Build} build */
const inputRule = (repo, { program, packages, also }) => {
  const record = recordOf({
    root: repo.root,
    revision: '',
    porcelain: '',
    program,
    packages,
    read: also,
  });
  return (/** @type {string} */ file) => isInput(file, record);
};

/**
 * The tests that read a changed file, or run a program built from one, with no import between them.
 * @param {LoadedRepo} repo @param {readonly string[]} touched @returns {readonly Picked[]}
 */
export const changeReaders = (repo, touched) => {
  const walked = walk(repo, touched);
  const sources = touched.filter((f) => !isPatch(f));
  const built = BUILDS.filter(({ program }) => repo.files.includes(program)).flatMap((build) =>
    walked.has(build.program) || sources.some(inputRule(repo, build))
      ? importingTests(repo, build.users(repo)).map((f) => ({ f, why: `runs ${build.name}` }))
      : [],
  );
  const configured = walked.has(EXTENSION_CONFIG)
    ? repo.files.filter((f) => f.startsWith(EXTENSION) && isTest(f))
    : [];
  const byPath = [...walked.values()]
    .filter((at) => at.read && isTest(at.file))
    .map((at) => ({ f: at.file, why: 'reads a changed file by its path' }));
  return once([
    ...patchReaders(repo, touched),
    ...configured.map((f) => ({ f, why: `runs under ${EXTENSION_CONFIG}` })),
    ...built,
    ...byPath,
  ]);
};

/** The tests whose subject is the whole tree: every change is theirs. @param {LoadedRepo} repo @returns {readonly Picked[]} */
export const treeReaders = (repo) => {
  const scans = treeScanners(repo.graph).filter((f) => !/^\/\/ @layer e2e\b/u.test(repo.text(f)));
  const fitness = repo.files.filter((f) => f.startsWith(FITNESS) && isTest(f));
  return once([...fitness, ...scans].map((f) => ({ f, why: 'checks the whole repo' })));
};

// No test reads these: prose, and what the static legs alone read.
const ASIDE =
  /\.md$|^docs\/|(?:^|\/)(?:tsconfig(?:\.\w+)?\.json|LICENSE|\.gitignore)$|\.d\.ts$|^\.jscpd|^packages\/config\/knip\.json$/u;

/**
 * Whether no rule knows a reader of a changed file. A test is its own reader; an import is one too, one for types included, as
 * tsc checks those.
 * @param {LoadedRepo} repo @param {string} file
 */
const isUnread = (repo, file) => {
  if (isTest(file) || ASIDE.test(file) || isTypesOnly(repo.graph, file)) {
    return false;
  }
  return isPatch(file) ? readersOfPatch(repo, file).length === 0 : walk(repo, [file]).size <= 1;
};

/** What makes a change run every test, by what is printed for it. @type {readonly { readonly what: string, readonly hit: (repo: LoadedRepo, file: string) => boolean }[]} */
const FULL_RUN_RULES = Object.freeze([
  { what: 'run-all trigger', hit: (_repo, file) => runAllTrigger(file) !== undefined },
  {
    what: 'an unmapped path under patches/',
    hit: (_repo, file) => /^patches\//iu.test(file) && !isPatch(file),
  },
  { what: 'a vendor pin or file', hit: (_repo, file) => /^vendor\//u.test(file) },
  { what: 'a package manifest', hit: (_repo, file) => MANIFEST.test(file) },
  { what: 'no test is known to read', hit: isUnread },
]);

/**
 * Why a change runs every test, undefined when it does not.
 * @param {LoadedRepo} repo @param {readonly string[]} touched @returns {string | undefined}
 */
export const fullRunReason = (repo, touched) => {
  for (const { what, hit } of FULL_RUN_RULES) {
    const file = touched.find((f) => hit(repo, f));
    if (file !== undefined) {
      return `${what} ${file}`;
    }
  }
  return undefined;
};
