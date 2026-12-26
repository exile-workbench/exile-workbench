// The stale-build check behind scripts/start-overlay.ps1 (S16 R33, R47): a daemon bundle or APT main's build whose inputs changed between the commit it was built from and the checkout's HEAD, that is missing or whose build did not finish, is rebuilt, a daemon running from it stopped first, saying why before and how long after; a failed rebuild refuses the start. Exports embeddedRevision, formatRevision, parts, runStartCheck, gitState.
// Usage: node apps/overlay/build/start-check.mjs. Exit 0 start, 1 refused (a rebuild failed), 2 did not run (git unreadable).
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import console from 'node:console';
import { homedir } from 'node:os';
import { join, posix, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath, URL } from 'node:url';
import { createClock } from '../src/adapters/clock.ts';
import { isInput, parseRecord, RECORD_NAME } from '../../../scripts/build-inputs.mjs';
import { ensureBackupExe, NATIVE_EXES } from '../../../scripts/cargo-legs.mjs';
import { dataDirOf } from '../src/main/folders.ts';
import { runningDaemon } from './running-daemon.mjs';

// The define both builds embed: the daemon's EW_BUILD (apps/daemon/tsdown.config.ts), the overlay's EW_OVERLAY_BUILD
// (apps/overlay/build/build-overlay.mjs). A bundler may print the key quoted or not.
const REVISION = /"?revision"?\s*:\s*"([0-9a-f]{40}(?:-dirty)?)"/gu;
const DIRTY = '-dirty';

/**
 * @typedef {{
 *   readonly name: string;
 *   readonly file: string;
 *   readonly label: string;
 *   readonly command: (root: string) => { readonly file: string; readonly args: readonly string[] };
 * }} Part
 */

/**
 * The parts the overlay start runs, each with the file whose revision is read and the command that rebuilds it. The
 * daemon's build runs through cmd.exe because pnpm is a .cmd shim (DEP0190); every argument is a constant.
 * @returns {readonly Part[]}
 */
export const parts = () => [
  {
    name: 'daemon',
    file: 'apps/daemon/dist/daemon.mjs',
    label: 'pnpm -C apps/daemon build',
    command: () => ({ file: 'cmd.exe', args: ['/d', '/s', '/c', 'pnpm -C apps/daemon build'] }),
  },
  {
    name: 'overlay',
    file: '.build/vendor/apt/main/dist/main.js',
    label: 'node apps/overlay/build/build-overlay.mjs',
    command: (/** @type {string} */ root) => ({
      file: process.execPath,
      args: [join(root, 'apps', 'overlay', 'build', 'build-overlay.mjs')],
    }),
  },
];

/** The one revision a bundle embeds, null when it names none or two different ones. @param {string} text */
export const embeddedRevision = (text) => {
  const found = new Set([...text.matchAll(REVISION)].map((match) => match[1]));
  const [only] = found;
  return found.size === 1 && only !== undefined ? only : null;
};

/** The revision a build records: the commit, `-dirty` when the tree had any change. @param {string} head @param {string} porcelain */
export const formatRevision = (head, porcelain) =>
  porcelain.trim() === '' ? head.trim() : `${head.trim()}${DIRTY}`;

/** @param {string} revision */
const short = (revision) => revision.slice(0, 8) + (revision.endsWith(DIRTY) ? DIRTY : '');

/**
 * A part's build as found: the revision it embeds (null = missing or none) and the record of what it read, null when
 * it left none or the one there is of another build.
 * @typedef {{ readonly revision: string | null; readonly record: import('../../../scripts/build-inputs.mjs').BuildRecord | null }} Built
 */

/** The files changed between a build's commit and HEAD, null when git cannot compare them. @typedef {(commit: string) => readonly string[] | null} ChangedSince */

/**
 * Why a build of another commit is stale, null when nothing it reads changed since (S16 R47). Uncommitted changes it
 * was built from count as changed: HEAD may not hold them.
 * @param {string} commit @param {Built} built @param {ChangedSince} changedSince
 */
const staleBecause = (commit, { record }, changedSince) => {
  if (record === null) {
    return 'it left no record of what it read';
  }
  const changed = changedSince(commit);
  if (changed === null) {
    return 'git cannot compare the two';
  }
  const inputs = [...changed, ...record.dirty].filter((file) => isInput(file, record));
  const [first] = inputs;
  return first === undefined ? null : `changed inputs: ${String(inputs.length)}, first ${first}`;
};

/**
 * The native programs' state once the start ensured them (scripts/cargo-legs.mjs, S9 R46).
 * @typedef {{ readonly status: string; readonly detail: readonly string[] }} Natives
 */

/**
 * Why the daemon's dist/ needs the native programs copied again, null when it holds them or they are not fresh. The dev
 * build copies them only while their stamp is fresh (S9 E26), so a dist built after a native/ change lacks them and the
 * vision module is off until a build after the programs are rebuilt.
 * @param {Natives} natives @param {(file: string) => boolean} exists
 */
const nativesWhy = (natives, exists) => {
  if (natives.status === 'BUILT') {
    return 'the native programs were rebuilt';
  }
  if (natives.status !== 'FRESH') {
    return null;
  }
  const missing = NATIVE_EXES.map((name) => `apps/daemon/dist/${name}`).find(
    (file) => !exists(file),
  );
  return missing === undefined ? null : `${missing} is missing`;
};

/** What planStart reads. @typedef {{ readonly head: string; readonly dirty: boolean; readonly built: (part: Part) => Built; readonly changedSince: ChangedSince; readonly natives: Natives; readonly exists: (file: string) => boolean }} StartState */

/**
 * Why a part is rebuilt, or the line about one that is started as it is; neither for a clean build of the checkout.
 * @param {Part} part @param {Pick<StartState, 'head' | 'built' | 'changedSince'>} state
 * @returns {{ readonly why?: string; readonly note?: string }}
 */
const judge = (part, { head, built: read, changedSince }) => {
  const built = read(part);
  const { revision, record } = built;
  if (revision === null) {
    return { why: `${part.file} is missing or names no revision` };
  }
  const commit = revision.replace(DIRTY, '');
  if (commit !== head) {
    const stale = staleBecause(commit, built, changedSince);
    return stale === null
      ? {
          note: `the ${part.name} is from ${short(revision)}: nothing it reads changed up to ${short(head)}`,
        }
      : { why: `built from ${short(revision)}, the checkout is ${short(head)}, ${stale}` };
  }
  if (record === null) {
    return { why: `its build at ${short(head)} did not finish, it left no ${RECORD_NAME}` };
  }
  return revision.endsWith(DIRTY)
    ? { note: `the ${part.name} was built from uncommitted changes at ${short(head)}` }
    : {};
};

/**
 * What the start does: the parts to rebuild with why, and the lines to print. A missing build, one that left no record (the
 * last thing a build writes, so it did not finish) or one an input of which changed rebuilds; a dirty tree or a dirty build at the same commit is reported and started (A13). A daemon whose dist
 * lacks the fresh native programs rebuilds too.
 * @param {StartState} state
 */
const planStart = (state) => {
  /** @type {{ part: Part; why: string }[]} */
  const rebuild = [];
  /** @type {string[]} */
  const notes = [];
  if (state.natives.status !== 'FRESH' && state.natives.status !== 'BUILT') {
    notes.push(
      `the native programs are not fresh (${state.natives.status}: ${state.natives.detail.join(' | ')}): the daemon starts without them, its vision and backup off`,
    );
  }
  for (const part of parts()) {
    const { why, note } = judge(part, state);
    if (why !== undefined) {
      rebuild.push({ part, why });
    } else if (note !== undefined) {
      notes.push(note);
    }
  }
  const daemonNatives = nativesWhy(state.natives, state.exists);
  const [daemon] = parts();
  if (
    daemonNatives !== null &&
    daemon !== undefined &&
    !rebuild.some(({ part }) => part.name === daemon.name)
  ) {
    rebuild.unshift({ part: daemon, why: daemonNatives });
  }
  if (state.dirty) {
    notes.push(
      `the checkout has uncommitted changes: a build at ${short(state.head)} may not hold them`,
    );
  }
  return { rebuild, notes };
};

/** @param {Part} part @param {(file: string) => string | null} read @returns {Built} */
const builtOf = (part, read) => {
  const text = read(part.file);
  const revision = text === null ? null : embeddedRevision(text);
  const left = read(posix.join(posix.dirname(part.file), RECORD_NAME));
  const record = left === null ? null : parseRecord(left);
  return { revision, record: record !== null && record.revision === revision ? record : null };
};

const END_IT =
  'Fix: open Task Manager, on the Details tab end the process with PID <pid>, then start Exile Workbench again';

/**
 * Why the daemon's files are not free, in the user's words: a box shows the line (start-overlay.ps1).
 * @type {Readonly<Record<Exclude<import('./running-daemon.mjs').Stopped, 'gone'>, string>>}
 */
const NOT_STOPPED = Object.freeze({
  runs: `the old daemon is still running and did not stop when asked, so the new version cannot be built. ${END_IT}`,
  another: `the old daemon is still running, and another copy's daemon answers in its place, so the new version cannot be built. ${END_IT}`,
  'no-token': `the old daemon is still running and cannot be asked to stop, because its file daemon-token cannot be read, so the new version cannot be built. ${END_IT}`,
  refused: `the old daemon is still running and cannot be asked to stop, because settings.json cannot be read, so the new version cannot be built. ${END_IT}`,
  unknown:
    'an old daemon may still be running, and Windows did not say what the process with PID <pid> is, so the new version was not built. Fix: restart the PC, then start Exile Workbench again',
});

/**
 * Stops the daemon that holds the native files the daemon's build replaces (R33, amended 23.12.2026), true when none does
 * any more.
 * @param {Pick<Ports, 'runningDaemon' | 'say'>} ports
 */
const freeDaemonFiles = async (ports) => {
  const running = await ports.runningDaemon();
  if (running === null) {
    return true;
  }
  const pid = String(running.pid);
  ports.say(
    `start-overlay: stopping the running daemon first, process ${pid} holds the files of its build`,
  );
  const stopped = await running.stop();
  if (stopped === 'gone') {
    return true;
  }
  ports.say(`start-overlay: ${NOT_STOPPED[stopped].replace('<pid>', pid)}`);
  return false;
};

/**
 * The check's ports: git, the bundle reads, the build runs, the clock and the output.
 * @typedef {{
 *   readonly git: (args: readonly string[]) => string | null;
 *   readonly read: (file: string) => string | null;
 *   readonly exists: (file: string) => boolean;
 *   readonly natives: Natives;
 *   readonly runningDaemon: () => Promise<import('./running-daemon.mjs').RunningDaemon | null>;
 *   readonly build: (part: Part) => { readonly code: number | null; readonly error: string | null };
 *   readonly nowMs: () => number;
 *   readonly say: (line: string) => void;
 * }} Ports
 */

/** The check over its ports. @param {Ports} ports @returns {Promise<0 | 1 | 2>} */
export const runStartCheck = async (ports) => {
  const head = ports.git(['rev-parse', 'HEAD']);
  const porcelain = ports.git(['status', '--porcelain']);
  if (head === null || porcelain === null) {
    ports.say('start-overlay: did not run: git could not read the checkout');
    return 2;
  }
  const plan = planStart({
    head: head.trim(),
    dirty: porcelain.trim() !== '',
    built: (part) => builtOf(part, ports.read),
    natives: ports.natives,
    exists: ports.exists,
    changedSince: (commit) =>
      ports
        // Plumbing, so no diff setting of the user hides a file; a submodule's moved pin is its path.
        .git(['diff-tree', '-r', '-z', '--name-only', '--no-renames', commit, head.trim()])
        ?.split('\0')
        .filter((file) => file !== '') ?? null,
  });
  for (const note of plan.notes) {
    ports.say(`start-overlay: note: ${note}`);
  }
  for (const { part, why } of plan.rebuild) {
    ports.say(`start-overlay: rebuilding the ${part.name}: ${why} (${part.label})`);
    if (part.name === 'daemon' && !(await freeDaemonFiles(ports))) {
      return 1;
    }
    const started = ports.nowMs();
    const run = ports.build(part);
    const took = `${String(Math.round((ports.nowMs() - started) / 1000))} s`;
    if (run.code !== 0) {
      const cause = run.error ?? `exit code ${String(run.code)}`;
      ports.say(
        `start-overlay: the ${part.name} rebuild failed after ${took} (${cause}): not starting a stale build. Fix the build, then run ${part.label}`,
      );
      return 1;
    }
    const after = builtOf(part, ports.read).revision;
    if (after?.replace(DIRTY, '') !== head.trim()) {
      ports.say(
        `start-overlay: the ${part.name} rebuild ran but ${part.file} names ${after ?? 'no revision'}: not starting`,
      );
      return 1;
    }
    ports.say(`start-overlay: rebuilt the ${part.name} in ${took}`);
  }
  return 0;
};

// W8: a child that hangs (a git lock prompt, a stuck build) ends the start with its error instead of holding it.
const GIT_MS = 30_000;
const BUILD_MS = 600_000;

/** The checkout's revision in the build's form and its status, for build-overlay.mjs's define and record. @param {string} root */
export const gitState = (root) => {
  const git = (/** @type {string[]} */ args) =>
    execFileSync('git', ['-C', root, ...args], {
      encoding: 'utf8',
      windowsHide: true,
      timeout: GIT_MS,
    });
  const porcelain = git(['status', '--porcelain']);
  return { revision: formatRevision(git(['rev-parse', 'HEAD']), porcelain), porcelain };
};

const realPorts = (/** @type {string} */ root, /** @type {Natives} */ natives) => ({
  git: (/** @type {readonly string[]} */ args) => {
    const out = spawnSync('git', ['-C', root, ...args], {
      encoding: 'utf8',
      windowsHide: true,
      timeout: GIT_MS,
    });
    return out.status === 0 ? out.stdout : null;
  },
  read: (/** @type {string} */ file) => {
    const path = join(root, file);
    return existsSync(path) ? readFileSync(path, 'utf8') : null;
  },
  exists: (/** @type {string} */ file) => existsSync(join(root, file)),
  natives,
  runningDaemon: async () =>
    runningDaemon({
      // The folder the overlay this check starts will use, from the roaming folder Electron names it by.
      dataDir: dataDirOf({ getPath: () => join(homedir(), 'AppData', 'Roaming') }),
      dist: join(root, 'apps', 'daemon', 'dist'),
    }),
  build: (/** @type {Part} */ part) => {
    const command = part.command(root);
    const out = spawnSync(command.file, command.args, {
      cwd: root,
      stdio: 'inherit',
      windowsHide: true,
      timeout: BUILD_MS,
    });
    return { code: out.status, error: out.error === undefined ? null : out.error.message };
  },
  nowMs: createClock().monoMs,
  say: (/** @type {string} */ line) => {
    console.log(line);
  },
});

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  // A stale stamp builds the native programs here: the daemon build copies only fresh ones and never runs cargo (S9 E26).
  const natives = await ensureBackupExe({ build: true });
  process.exitCode = await runStartCheck(
    realPorts(fileURLToPath(new URL('../../..', import.meta.url)), natives),
  );
}
