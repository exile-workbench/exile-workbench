// pnpm t: the check while you work (ADR-0008). The changed tests, those beside the changed files and those that
// import them, and the light ones that judge the whole tree; ESLint and Prettier over the changed files, tsc and vue-tsc over their
// projects and those of every package that depends on a changed one, knip and dependency-cruiser over all. A test that starts a real program is named and left.
// Usage: pnpm t [--base <ref>], against the branch's start by default, uncommitted files with it.
// pnpm t --real <test file> -t "<case>" runs one case of a left one. Its decisions are functions of data, exported for their tests. Exit 0 pass, 1 fail or a new code file without a test, 2 did not run.
import { join, posix, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath, URL } from 'node:url';
import { parseArgs } from 'node:util';
import { gateText, POB_ENGINE_ENV, timeoutScale } from '../packages/config/testing/calibration.ts';
import { REAL_DISK } from './cargo-legs.mjs';
import {
  calibrate,
  changedChecks,
  CODE,
  endedByThrow,
  exitCodeOf,
  findTsconfigs,
  gameProbe,
  git,
  nowMs,
  print,
  report,
  repoPath,
  runVitest,
  select,
  tailOf,
  verdictLine,
  vitestEnv,
  vitestRunArgs,
} from './gate.mjs';
import { runFiles } from './landing-check.mjs';
import { dependentsOf } from './landing/dependents.mjs';
import {
  isReal,
  nearTests,
  reachedTests,
  treeTests,
  vendorsMissing,
  withinCap,
} from './landing/near.mjs';
import { isTest } from './landing/read-graph.mjs';
import { loadRepo, PLANTED } from './landing/repo.mjs';
import { groupLines } from './landing/select.mjs';
import { CROWD, giveWay } from './lib/processors.mjs';
import { workspaces } from './workspaces.mjs';

/** @typedef {import('./gate.mjs').Leg} Leg */
/** @typedef {import('./landing/repo.mjs').LoadedRepo} LoadedRepo */

// A helper half the repo's tests import is no light change: its importers wait for the run before the install.
const CAP = 60;
const REAL_LIMIT_MS = 600_000;

/** @param {readonly string[]} argv */
const parse = (argv) => {
  const { values } = parseArgs({
    args: [...argv],
    strict: true,
    allowPositionals: false,
    options: {
      base: { type: 'string' },
      root: { type: 'string' },
      real: { type: 'string' },
      case: { type: 'string', short: 't' },
    },
  });
  const root = resolve(values.root ?? fileURLToPath(new URL('../', import.meta.url)));
  return { root, base: values.base, real: values.real, name: values.case };
};

/**
 * vitest's environment and time limits. @param {ReturnType<typeof gameProbe>} probe
 */
const vitestSetup = async (probe) => {
  const calibration = calibrate(undefined);
  const timeouts = timeoutScale(calibration.ms, await probe, CROWD);
  const env = {
    ...vitestEnv(calibration, timeouts),
    // While you work the kept answers of PoB do, unless you asked for the engine.
    [POB_ENGINE_ENV]: gateText(POB_ENGINE_ENV),
  };
  return { timeouts, env };
};

const seconds = (/** @type {number} */ ms) => (ms / 1000).toFixed(1);

/** Runs one part and says what it found as soon as it ended. @param {string} name @param {() => Promise<readonly Leg[]>} part */
const timed = async (name, part) => {
  const start = nowMs();
  const legs = await part();
  legs.forEach(report);
  print(
    `touched: ${name} ${seconds(nowMs() - start)} s, done ${seconds(nowMs())} s after the start`,
  );
  return legs;
};

/** The submodules of `missing` that a failure names. @param {readonly string[]} missing @param {string} said */
const vendorsLacked = (missing, said) =>
  missing.filter((dir) => said.replaceAll(/[\\/]+/gu, '/').includes(dir));

/** @param {readonly string[]} dirs */
const vendorNote = (dirs) =>
  `${dirs.join(' and ')} is not here. Fix: git submodule update --init ${dirs.join(' ')}`;

/** The vitest leg: when each failed file names a submodule that is not here, it did not run. @param {readonly string[]} missing @param {Leg} l @returns {Leg} */
export const explained = (missing, l) => {
  const reasons = l.detail.filter((line) => line.startsWith('FAIL '));
  const lacked = reasons.map((line) => vendorsLacked(missing, line));
  const dirs = [...new Set(lacked.flat())];
  if (l.leg !== 'vitest' || dirs.length === 0) {
    return l;
  }
  return lacked.every((names) => names.length > 0)
    ? { ...l, status: 'DID-NOT-RUN', detail: [...reasons, vendorNote(dirs)] }
    : { ...l, detail: [...l.detail, vendorNote(dirs)] };
};

/** Whether this change deleted the test beside `file`. @param {import('./gate.mjs').Selection} sel @param {string} file */
const isLost = (sel, file) => {
  const { dir, name } = posix.parse(file);
  return sel.touched.some(
    (t) => isTest(t) && !sel.changed.includes(t) && t.startsWith(posix.join(dir, `${name}.`)),
  );
};

/** The code files of a change that no test is near to. @param {LoadedRepo} repo @param {import('./gate.mjs').Selection} sel */
export const bareFiles = (repo, sel) =>
  [...new Set([...sel.changed, ...repo.files.filter((f) => isLost(sel, f))])].filter(
    (f) =>
      CODE.test(f) && !isTest(f) && !f.startsWith(PLANTED) && nearTests(repo, [f]).length === 0,
  );

/**
 * Each of them by name. One of the base's files that had no test is a warning, as hundreds have none; a new one and one whose test was
 * deleted in this change are red.
 * @param {readonly string[]} bare @param {import('./gate.mjs').Selection} sel @param {readonly string[]} old those the base has
 * @returns {readonly Leg[]}
 */
export const untested = (bare, sel, old) => {
  const red = bare.flatMap((f) => {
    if (!old.includes(f)) {
      return [`${f} is new and has no test. Fix: add one beside it`];
    }
    return isLost(sel, f) ? [`${f} lost its test. Fix: put one beside it`] : [];
  });
  const warned = bare
    .filter((f) => old.includes(f) && !isLost(sel, f))
    .map((f) => `${f} has no test of its own, as before`);
  const status = red.length > 0 ? 'FAIL' : 'WARN';
  return bare.length === 0 ? [] : [{ leg: 'untested', status, ms: 0, detail: [...red, ...warned] }];
};

/** @param {string} root @param {string} base @param {readonly string[]} files */
const heldBy = async (root, base, files) =>
  files.length === 0
    ? []
    : (await git(root, ['ls-tree', '-r', '-z', '--name-only', base, '--', ...files])).split('\0');

/** @param {'SKIP' | 'DID-NOT-RUN'} status @param {string} why @returns {readonly Leg[]} */
const noTests = (status, why) => [{ leg: 'tests', status, ms: 0, detail: [why] }];

/**
 * What a change runs here, and the words for it. `none`: the leg in place of its own tests when none is left to run.
 * @param {LoadedRepo} repo @param {import('./gate.mjs').Selection} sel @param {string} base
 * @returns {{ readonly files: readonly string[], readonly none: readonly Leg[], readonly lines: readonly string[] }}
 */
export const planOf = (repo, sel, base) => {
  if (sel.touched.length === 0) {
    throw new Error(
      `nothing changed since ${base.slice(0, 9)}. The whole unit set: pnpm test:unit. The whole lint: pnpm lint`,
    );
  }
  const near = nearTests(repo, sel.touched);
  const { kept, wide } = withinCap(
    near.filter(({ f }) => !isReal(repo, f)),
    CAP,
  );
  const own = kept.map(({ f }) => f);
  const judges = treeTests(repo);
  const files = [...new Set([...own, ...judges])];
  const real = near.map(({ f }) => f).filter((f) => isReal(repo, f));
  const later = reachedTests(repo, sel.touched).filter((f) => !files.includes(f));
  const why = sel.touched.some((f) => CODE.test(f))
    ? 'no test is near this change'
    : 'no code file changed';
  const none =
    near.length > 0
      ? noTests('DID-NOT-RUN', 'every test of it is left to the run before the install')
      : noTests('SKIP', why);
  return {
    files,
    none: own.length > 0 ? [] : none,
    lines: [
      `touched: ${String(sel.touched.length)} files changed since ${base.slice(0, 9)}, ${String(files.length)} test files run, about ${String(later.length)} more wait for the run before the install`,
      ...groupLines(kept),
      ...(judges.length === 0
        ? []
        : [`touched: ${String(judges.length)} of them judge the whole tree`]),
      ...(wide.length === 0
        ? []
        : [
            `touched: over ${String(CAP)} files, so ${String(wide.length)} that only import a changed file are left to the run before the install`,
          ]),
      ...(real.length === 0
        ? []
        : [
            `touched: left to the run before the install: ${real.join(', ')}`,
            `touched: one case of one of them: pnpm t --real ${real[0] ?? ''} -t "<case>"`,
          ]),
    ],
  };
};

/** @param {string} root @param {string | undefined} ref @returns {Promise<number>} */
const touched = async (root, ref) => {
  const base = (await git(root, ['merge-base', ref ?? 'main', 'HEAD'])).trim();
  const probe = gameProbe(root);
  const [sel, repo] = await Promise.all([select(root, base), loadRepo(root, git)]);
  const { files, none, lines } = planOf(repo, sel, base);
  const tree = { all: workspaces(root), configs: findTsconfigs(root, ''), graph: repo.graph };
  const dependents = dependentsOf(tree, sel.touched);
  [...lines, dependents.line].forEach(print);
  const tests = async () => {
    if (files.length === 0) {
      return none;
    }
    const ran = await runFiles(root, files, await vitestSetup(probe));
    return [...none, ...ran.map((l) => explained(vendorsMissing(root), l))];
  };
  const checks = async () => {
    const bare = bareFiles(repo, sel);
    const [legs, old] = await Promise.all([
      changedChecks(root, sel, dependents),
      heldBy(root, base, bare),
    ]);
    return [...legs, ...untested(bare, sel, old)];
  };
  const legs = await Promise.all([timed('tests', tests), timed('the checks', checks)]);
  const code = exitCodeOf(legs.flat());
  print(verdictLine('touched', code));
  return code;
};

/** The end of one case: a name that matches none did not run, whatever vitest answers. @param {import('./gate.mjs').Run} r @param {string} file @returns {{ readonly code: number, readonly lines: readonly string[] }} */
export const caseEnd = (r, file) => {
  const counts = r.stdout.split('\n').find((line) => line.trim().startsWith('Tests ')) ?? '';
  if (r.error !== undefined || r.code === null || !/\d (?:passed|failed)/u.test(counts)) {
    return { code: 2, lines: [`touched: no case ran in ${file}`] };
  }
  return { code: r.code === 0 ? 0 : 1, lines: [] };
};

/** @param {string} root @param {string} given @param {string | undefined} name @returns {Promise<number>} */
const realCase = async (root, given, name) => {
  const file = repoPath(root)(resolve(root, given));
  if (name === undefined || name === '') {
    throw new Error('--real runs one case: add -t "<case>"');
  }
  if (!isTest(file) || !REAL_DISK.exists(join(root, file))) {
    throw new Error(`--real ${given} is no test file of this repo`);
  }
  const probe = gameProbe(root);
  const { timeouts, env } = await vitestSetup(probe);
  // vitest reads the name as a pattern.
  const args = [
    ...vitestRunArgs(timeouts, []),
    file,
    '-t',
    name.replaceAll(/[$()*+.?[\\\]^{|}]/gu, String.raw`\$&`),
  ];
  const r = await runVitest(args, { cwd: root, env, limitMs: REAL_LIMIT_MS });
  tailOf(r).forEach(print);
  const lacked = r.code === 0 ? [] : vendorsLacked(vendorsMissing(root), r.stdout + r.stderr);
  if (lacked.length > 0) {
    print(`touched: ${vendorNote(lacked)}`);
  }
  const { code, lines } = caseEnd(r, file);
  lines.forEach(print);
  print(`touched: ${seconds(nowMs())} s`);
  print(verdictLine('touched', code));
  return code;
};

/** A throw anywhere is "did not run". @param {readonly string[]} argv @returns {Promise<number>} */
export const main = async (argv) => {
  try {
    const { root, base, real, name } = parse(argv);
    return real === undefined ? await touched(root, base) : await realCase(root, real, name);
  } catch (error) {
    return endedByThrow('touched', error);
  }
};

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  giveWay();
  process.exitCode = await main(process.argv.slice(2));
}
