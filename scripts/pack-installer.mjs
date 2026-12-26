// The one installer (S38 R1, R2): builds the daemon and the overlay, stages the package, checks that nothing private ships, packs it with the pinned Velopack CLI and smokes the result. Nothing is uploaded, installed or registered.
// Usage: node scripts/pack-installer.mjs [--skip-build] [--allow-dirty] [--owner-data <folder>] [--skip-owner-values]. Exit 0 packed and smoked, 1 refused or failed (named), 2 did not run. Output: .build/installer/releases/.
import { spawnSync } from 'node:child_process';
import console from 'node:console';
import { existsSync, readdirSync, rmSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import process from 'node:process';
import { fileURLToPath, URL } from 'node:url';
import { parseArgs } from 'node:util';
import { gitState } from '../apps/overlay/build/start-check.mjs';
import { machineCargo } from './cargo-legs.mjs';
import { buildShip, runStep } from './pack/build.mjs';
import { checkPackage, comparandsOf, staleParts } from './pack/check.mjs';
import { missingRuntimes } from './pack/imports.mjs';
import { readRecord } from './pack/json.mjs';
import {
  filesUnder,
  groups,
  MAIN_EXE,
  PACK_ID,
  PACK_TITLE,
  packIdProblem,
  stage,
  USER_MODEL_ID,
} from './pack/layout.mjs';
import { writeLicences } from './pack/licences.mjs';
import { refuseLiveDaemon } from './pack/live-daemon.mjs';
import { smoke } from './pack/smoke.mjs';
import { DidNotRun } from './pack/smoke-vision.mjs';

const ROOT = fileURLToPath(new URL('../', import.meta.url)).replace(/[\\/]$/u, '');
const OUT = join(ROOT, '.build', 'installer');
const STAGE = join(OUT, 'stage');
const RELEASES = join(OUT, 'releases');
const MB = 1024 * 1024;

/** @param {readonly string[]} args */
const git = (args) => {
  const out = spawnSync('git', ['-C', ROOT, ...args], { encoding: 'utf8', windowsHide: true });
  return out.status === 0 ? out.stdout.trim() : '';
};

/** R2, R3, R4: what must hold before anything is built. @param {{ readonly dirty: boolean }} allowed */
const preflight = ({ dirty }) => {
  const problem = packIdProblem(PACK_ID);
  if (problem !== null) {
    throw new Error(problem);
  }
  for (const [path, fix] of [
    [join(ROOT, 'apps', 'overlay', 'node_modules'), 'pnpm install --frozen-lockfile'],
    [join(ROOT, 'vendor', 'apt', 'LICENSE'), 'git submodule update --init'],
    [join(ROOT, 'vendor', 'ee2', 'LICENSE'), 'git submodule update --init'],
    [join(ROOT, 'vendor', 'pob1', 'LICENSE.md'), 'git submodule update --init'],
    [join(ROOT, 'vendor', 'pob2', 'LICENSE.md'), 'git submodule update --init'],
  ]) {
    if (!existsSync(path ?? '')) {
      throw new DidNotRun(`${path ?? ''} is missing. Fix: ${fix ?? ''}`);
    }
  }
  const { revision } = gitState(ROOT);
  if (!/^[0-9a-f]{40}/u.test(revision)) {
    throw new DidNotRun(`git names no revision of ${ROOT}`);
  }
  if (revision.endsWith('-dirty') && !dirty) {
    throw new DidNotRun(
      'the tree has changes: a version must name a commit. Fix: commit them, or pass --allow-dirty',
    );
  }
  const { version } = readRecord(join(ROOT, 'package.json'));
  if (typeof version !== 'string' || !/^\d+\.\d+\.\d+$/u.test(version)) {
    throw new Error(`the root package.json's version is not x.y.z: ${String(version)}`);
  }
  return { version, revision };
};

/** The bundles whose package list the pack reads (R7). @param {string} dir */
const bundlesOf = (dir) => [
  ...readdirSync(join(dir, 'daemon'))
    .filter((name) => name.endsWith('.mjs'))
    .map((name) => join(dir, 'daemon', name)),
  join(dir, 'resources', 'app', 'dist', 'main.js'),
  join(dir, 'resources', 'app', 'dist', 'boot.js'),
];

/** R6. The data folder of this PC may be absent, one named on the command line may not. @param {string | undefined} asked @param {{ readonly skipOwner: boolean }} how */
const comparands = (asked, { skipOwner }) => {
  if (asked !== undefined && !existsSync(join(asked, 'settings.json'))) {
    throw new DidNotRun(`--owner-data ${asked} holds no settings.json`);
  }
  const main = git(['rev-parse', '--path-format=absolute', '--git-common-dir']);
  const compared = comparandsOf({
    ownerData: asked ?? join(homedir(), 'AppData', 'Local', 'ExileWorkbench'),
    checkouts: [ROOT, ...(main === '' ? [] : [dirname(main)])],
  });
  if (compared.refusal !== null && !skipOwner) {
    throw new DidNotRun(compared.refusal);
  }
  return compared;
};

/** R6. @param {ReturnType<typeof comparands>} compared */
const checkStage = ({ values, hashes, skipped }) => {
  const email = git(['config', 'user.email']);
  const findings = checkPackage({
    dir: STAGE,
    paths: [
      { kind: "the checkout's path", value: ROOT },
      { kind: "the user's profile path", value: homedir() },
    ],
    values: [...values, ...(email === '' ? [] : [{ kind: "git's e-mail", value: email }])],
    hashes,
  });
  if (findings.length > 0) {
    const shown = findings.slice(0, 40).map(({ file, kind }) => `  ${file}: ${kind}`);
    throw new Error(`${String(findings.length)} files must not ship:\n${shown.join('\n')}`);
  }
  console.log('pack: nothing private in the package');
  console.log(
    `pack: compared with ${String(values.length)} owner values and ${String(hashes.size)} private files`,
  );
  for (const what of skipped) {
    console.log(`pack: NOT COMPARED with ${what}`);
  }
};

/** R5a: a program of the package that does not start on a PC without the Visual C++ runtime. */
const checkRuntimes = () => {
  const findings = missingRuntimes(STAGE);
  if (findings.length > 0) {
    const shown = findings.map(({ file, kind }) => `  ${file}: ${kind}`);
    throw new Error(`the package does not run on a clean PC:\n${shown.join('\n')}`);
  }
  console.log('pack: no program needs a runtime that Windows lacks');
};

/** @param {string} version */
const pack = (version) => {
  rmSync(RELEASES, { recursive: true, force: true });
  runStep('restore the pinned vpk', 'dotnet', { args: ['tool', 'restore'], cwd: ROOT });
  runStep('vpk pack', 'dotnet', {
    cwd: ROOT,
    args: [
      ...['tool', 'run', 'vpk', '--', '--yes', '--skip-updates', '--legacyConsole', 'pack'],
      ...['--packId', PACK_ID, '--packVersion', version, '--packTitle', PACK_TITLE],
      ...['--packAuthors', PACK_TITLE, '--packDir', STAGE, '--mainExe', MAIN_EXE],
      ...['--aumid', USER_MODEL_ID, '--icon', join(STAGE, 'icon.ico'), '--delta', 'None'],
      // D-S38-1: boot.ts handles the hooks itself, so vpk finds no VelopackApp call.
      ...['--skipVeloAppCheck', '--outputDir', RELEASES],
      ...['--releaseNotes', join(ROOT, 'scripts', 'pack', 'release-notes.md')],
    ],
  });
};

/** The report: each group's files and size, then the artefacts. */
const report = () => {
  const seen = new Set();
  const sized = (/** @type {string} */ prefix) =>
    filesUnder(STAGE)
      .filter((file) => !seen.has(file) && (file === prefix || file.startsWith(prefix)))
      .reduce(
        (sum, file) => {
          seen.add(file);
          return { files: sum.files + 1, bytes: sum.bytes + statSync(join(STAGE, file)).size };
        },
        { files: 0, bytes: 0 },
      );
  /** @param {string} name @param {{ readonly files: number, readonly bytes: number }} size */
  const line = (name, { files, bytes }) => {
    console.log(
      `  ${name.padEnd(16)} ${String(files).padStart(5)} files ${(bytes / MB).toFixed(1).padStart(8)} MB`,
    );
  };
  console.log('pack: the package by group');
  const all = groups(ROOT).filter((group) => group.to !== '');
  for (const name of new Set(all.map((group) => group.group))) {
    const parts = all.filter((group) => group.group === name).map((group) => sized(group.to));
    line(name, {
      files: parts.reduce((sum, part) => sum + part.files, 0),
      bytes: parts.reduce((sum, part) => sum + part.bytes, 0),
    });
  }
  line('licences', sized('licenses/'));
  line('Electron', sized(''));
  for (const name of readdirSync(RELEASES)) {
    console.log(
      `pack: ${join(RELEASES, name)} ${(statSync(join(RELEASES, name)).size / MB).toFixed(1)} MB`,
    );
  }
};

const main = async () => {
  const { values } = parseArgs({
    options: {
      'skip-build': { type: 'boolean' },
      'allow-dirty': { type: 'boolean' },
      'owner-data': { type: 'string' },
      'skip-owner-values': { type: 'boolean' },
    },
  });
  refuseLiveDaemon(ROOT);
  const { version, revision } = preflight({ dirty: values['allow-dirty'] === true });
  const compared = comparands(values['owner-data'], {
    skipOwner: values['skip-owner-values'] === true,
  });
  console.log(`pack: ${PACK_TITLE} ${version} (${revision})`);
  if (values['skip-build'] !== true) {
    buildShip(ROOT);
  }
  stage({ root: ROOT, out: STAGE, version, revision, packId: PACK_ID });
  const stale = staleParts(STAGE, revision);
  if (stale.length > 0) {
    throw new Error(stale.join('; '));
  }
  const cargo = machineCargo();
  if (!cargo.ok) {
    throw new DidNotRun(cargo.why);
  }
  writeLicences({ root: ROOT, out: STAGE, cargo: cargo.path, bundles: bundlesOf(STAGE) });
  checkStage(compared);
  checkRuntimes();
  pack(version);
  const zip = readdirSync(RELEASES).find((name) => name.endsWith('-Portable.zip'));
  if (zip === undefined) {
    throw new Error('vpk wrote no portable archive');
  }
  await smoke({ zip: join(RELEASES, zip), version, revision });
  report();
  return 0;
};

/** @param {unknown} error */
const failed = (error) => {
  const why = error instanceof Error ? error.message : String(error);
  const usage = error instanceof TypeError && 'code' in error;
  console.error(`pack: ${error instanceof DidNotRun || usage ? 'did not run' : 'FAILED'}: ${why}`);
  return error instanceof DidNotRun || usage ? 2 : 1;
};

process.exitCode = await main().catch(failed);
