// The check before an install (ADR-0008): the static legs over the whole tree and the tests the change can reach.
// Usage: node scripts/landing-check.mjs --base <main's tip before the branch> --before-install [--again] | --list [--root <repo>]. Exit 0 pass,
// 1 fail, 2 did not run. While you work: pnpm t.
// --list prints the choice and runs nothing: it ends DID NOT RUN. The run never moves the full-green record.
import process from 'node:process';
import { resolve } from 'node:path';
import { fileURLToPath, URL } from 'node:url';
import { parseArgs } from 'node:util';
import { timeoutScale } from '../packages/config/testing/calibration.ts';
import {
  calibrate,
  cargoLegs,
  endedByThrow,
  exitCodeOf,
  gameProbe,
  git,
  HERE,
  nowMs,
  print,
  report,
  verdictLine,
  vitestEnv,
  vitestRun,
  vitestRunArgs,
  wallMs,
  wholeTreeChecks,
} from './gate.mjs';
import { beforeInstall } from './landing/before-install.mjs';
import { describeRecord, readRecord } from './landing/full-record.mjs';
import { chooseForLanding, groupLines, resolveBase } from './landing/select.mjs';
import { skipLeg } from './landing/skips.mjs';
import { CROWD, freeWorkers, giveWay, POB_WORKER_BYTES } from './lib/processors.mjs';

/** @typedef {import('./gate.mjs').Leg} Leg */

// The whole suite took about 15 minutes on this machine (21.12.2026): a hang guard, not a speed check.
const VITEST_LIMIT_MS = 1_500_000;
// Windows refuses a command line past 32767 characters.
const FILTER_CHARS = 24_000;
// 22.12.2026, a loaded machine: 700 files with most of the e2e ones passed the 25 minutes.
const RUN_FILES = 400;

/**
 * The files in as few vitest runs as a command line and the time limit allow, dealt in turn: the listing holds the slow e2e files
 * side by side.
 * @param {readonly string[]} files @returns {readonly (readonly string[])[]}
 */
export const batches = (files) => {
  const chars = files.reduce((sum, file) => sum + file.length + 3, 0);
  const count = Math.max(1, Math.ceil(chars / FILTER_CHARS), Math.ceil(files.length / RUN_FILES));
  return Array.from({ length: count }, (_, i) => files.filter((_file, at) => at % count === i));
};

/** A run that counted fewer files than it was given skipped some: never a pass. @param {import('./gate.mjs').VitestRun} ran @param {number} asked @returns {readonly Leg[]} */
export const countedLegs = (ran, asked) =>
  ran.legs.some((l) => l.status === 'DID-NOT-RUN') || ran.files >= asked
    ? ran.legs
    : [
        ...ran.legs,
        {
          leg: 'vitest-count',
          status: 'DID-NOT-RUN',
          ms: 0,
          detail: [`${String(asked)} test files picked, ${String(ran.files)} ran`],
        },
      ];

/** @param {readonly string[]} argv */
const parse = (argv) => {
  const { values } = parseArgs({
    args: [...argv],
    strict: true,
    allowPositionals: false,
    options: {
      base: { type: 'string' },
      root: { type: 'string' },
      list: { type: 'boolean' },
      'before-install': { type: 'boolean' },
      again: { type: 'boolean' },
    },
  });
  if (values.base === undefined || values.base === '') {
    throw new Error("--base <main's tip before the branch> is missing");
  }
  const root = resolve(values.root ?? fileURLToPath(new URL('../', import.meta.url)));
  return {
    root,
    base: values.base,
    listOnly: values.list === true,
    isAsked: values['before-install'] === true,
    isAgain: values.again === true,
  };
};

/** A PoB e2e file brings an engine to its worker (the vitest project pob-e2e). @param {readonly string[]} files */
export const machineFor = (files) =>
  files.some((file) => /^packages\/pob\/.*\.e2e\.test\.ts$/u.test(file))
    ? { workerBytes: POB_WORKER_BYTES }
    : {};

/**
 * The files in as many vitest runs as they need, one at a time: two would share the machine and the overlay's build folder.
 * @param {string} root @param {readonly string[]} given
 * @param {{ readonly timeouts: import('./gate.mjs').TimeoutScale, readonly env: Record<string, string | undefined> }} how
 * @returns {Promise<readonly Leg[]>}
 */
export const runFiles = async (root, given, { timeouts, env }) => {
  const { workers, line } = freeWorkers(HERE.env, machineFor(given));
  print(line);
  /** @type {Leg[]} */ const legs = [];
  /** @type {import('./gate.mjs').VitestRun[]} */ const runs = [];
  for (const files of batches(given)) {
    const ran = await vitestRun(root, {
      args: [...vitestRunArgs(timeouts), `--maxWorkers=${String(workers)}`, ...files],
      env,
      timeouts,
      picked: files,
      limitMs: VITEST_LIMIT_MS,
    });
    legs.push(...countedLegs(ran, files.length));
    runs.push(ran);
  }
  return [...legs, skipLeg(runs)];
};

/** @param {string} root @param {import('./landing/select.mjs').Choice} choice @returns {Promise<readonly Leg[]>} */
const testLegs = async (root, { sel, all, picked, main }) => {
  const calibration = calibrate(undefined);
  print(calibration.line);
  const timeouts = timeoutScale(calibration.ms, await gameProbe(root), CROWD);
  const env = vitestEnv(calibration, timeouts);
  const chosen = { ok: /** @type {const} */ (true), ms: 0, all: [...all], picked: [...picked] };
  const cargo = await cargoLegs(root, sel, { chosen, env });
  return [...cargo, ...(await runFiles(root, main, { timeouts, env }))];
};

/** @type {{ readonly choose: typeof chooseForLanding, readonly checks: (root: string) => Promise<readonly import('./gate.mjs').Leg[]>, readonly tests: (root: string, choice: import('./landing/select.mjs').Choice) => Promise<readonly import('./gate.mjs').Leg[]> }} */
const REAL_PARTS = Object.freeze({
  choose: chooseForLanding,
  checks: wholeTreeChecks,
  tests: testLegs,
});

/** @param {string} root @param {string} base @param {{ readonly listOnly: boolean, readonly record: import('./landing/full-record.mjs').FullRecord, readonly parts?: typeof REAL_PARTS }} how @returns {Promise<number>} */
export const landing = async (root, base, { listOnly, record, parts = REAL_PARTS }) => {
  const start = nowMs();
  const recordLines = describeRecord(record, wallMs());
  recordLines.forEach(print);
  const choice = await parts.choose(root, base, { red: record.red });
  const { sel, all, picked, fullWhy } = choice;
  print(
    `landing: ${String(sel.touched.length)} changed files pick ${String(picked.length)} of ${String(all.length)} test files`,
  );
  if (fullWhy !== undefined) {
    print(`landing: every test runs: ${fullWhy}`);
  }
  groupLines(picked).forEach(print);
  print('landing: the budget tests are left to the daily full run');
  if (listOnly) {
    print(`${verdictLine('landing', 2)} (--list)`);
    return 2;
  }
  const legs = [...(await parts.checks(root)), ...(await parts.tests(root, choice))];
  legs.forEach(report);
  const code = exitCodeOf(legs);
  print(`landing: ${String(Math.round((nowMs() - start) / 1000))} s`);
  // Said again where it is read: a green landing says nothing of the rest of the suite.
  recordLines.filter((line) => line.includes('!!!')).forEach(print);
  print(verdictLine('landing', code));
  return code;
};

/** @param {readonly string[]} argv @returns {Promise<number>} */
const start = async (argv) => {
  const { root, base: ref, listOnly, isAsked, isAgain } = parse(argv);
  const read = async () => {
    const base = await resolveBase(root, ref);
    const commonDir = await git(root, ['rev-parse', '--path-format=absolute', '--git-common-dir']);
    return { base, record: readRecord(commonDir.trim()) };
  };
  const go = async () => {
    const { base, record } = await read();
    print(`landing: base ${(await git(root, ['log', '-1', '--format=%h %cI %s', base])).trim()}`);
    return landing(root, base, { listOnly, record });
  };
  if (listOnly) {
    return go();
  }
  // The files known red join the choice, so another set of them is another check.
  const command = async () => {
    const { base, record } = await read();
    return ['landing', base, ...record.red].join(' ');
  };
  return beforeInstall({ who: 'landing', command, root, isAsked, isAgain, ...HERE }, async () => {
    giveWay();
    return { code: await go(), isWhole: true };
  });
};

/** A throw anywhere is "did not run". @param {readonly string[]} argv @returns {Promise<number>} */
export const main = async (argv) => {
  try {
    return await start(argv);
  } catch (error) {
    return endedByThrow('landing', error);
  }
};

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2));
}
