// The smoke of the packed program (S38 R8, AC3, AC12): the portable archive unpacked under a path with a space and Cyrillic letters, its native modules loaded, its daemon started by its own node on a temporary data folder and a free port, and its entry run with the main module replaced. Headless: no window, shortcut, registry entry or real data folder. Exports statusNow, smokeFolder, inTemporaryFolder, smoke.
import { spawn, spawnSync } from 'node:child_process';
import console from 'node:console';
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, URL } from 'node:url';
import { createClock } from '../../apps/overlay/src/adapters/clock.ts';
import { createDaemonClient } from '../../apps/overlay/src/main/daemon-client/client.ts';
import { windowsTar } from '../fetch-node.mjs';
import { isRecord, parseRecord, readRecord } from './json.mjs';
import { MAIN_EXE } from './layout.mjs';
import { smokeVision } from './smoke-vision.mjs';

/** @typedef {import('../../apps/overlay/src/adapters/clock.ts').Clock} Clock */
/** @typedef {import('../../apps/overlay/src/main/daemon-client/client.ts').DaemonClient} DaemonClient */

// A friend's Windows user name may be written in Cyrillic: five such letters, a space and a Latin word.
const FOLDER = 'Проба pack';
const READY_WITHIN_MS = 60_000;
// S7 R8's stop ceiling over two stores.
const EXIT_WITHIN_MS = 90_000;
const POLL_MS = 250;
const PROBE = fileURLToPath(new URL('native-probe.cjs', import.meta.url));

/** @param {string} what @param {readonly [string, ...string[]]} command @param {{ readonly want?: number, readonly cwd?: string }} [how] */
const run = (what, [exe, ...args], { want = 0, cwd = tmpdir() } = {}) => {
  const out = spawnSync(exe, args, { encoding: 'utf8', windowsHide: true, timeout: 120_000, cwd });
  if (out.status !== want) {
    throw new Error(
      `${what}: exit ${String(out.status)}, expected ${String(want)}: ${out.error?.message ?? out.stderr.trim()}`,
    );
  }
  return out;
};

/** @param {string} zip @param {string} work */
const unpack = (zip, work) => {
  const plain = join(work, 'x');
  mkdirSync(plain);
  run('unpack', [windowsTar(), '-xf', zip, '-C', plain]);
  const home = join(work, FOLDER);
  renameSync(plain, home);
  return join(home, 'current');
};

const freePort = async () =>
  new Promise((/** @type {(port: number) => void} */ resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      server.close(() => {
        resolve(typeof address === 'object' && address !== null ? address.port : 0);
      });
    });
  });

/** The daemon's `/status` when it is ready, else null. @param {Pick<DaemonClient, 'status'>} client @public */
export const statusNow = async (client) => {
  const answer = await client.status();
  const status = answer.kind === 'answer' ? parseRecord(answer.body) : {};
  return status['ready'] === true ? status : null;
};

/** The same, waited for; null when it was not in time. @param {DaemonClient} client @param {Clock} clock */
const readyStatus = async (client, clock) => {
  for (let waited = 0; waited < READY_WITHIN_MS; waited += POLL_MS) {
    const status = await statusNow(client);
    if (status !== null) {
      return status;
    }
    await clock.wait(POLL_MS);
  }
  return null;
};

/** @param {string} current @param {string} dataDir @param {number} port */
const startDaemon = (current, dataDir, port) => {
  const child = spawn(
    join(current, 'bin', 'exile-workbench-daemon.exe'),
    [join(current, 'daemon', 'daemon.mjs'), '--data-dir', dataDir, '--port', String(port)],
    { cwd: tmpdir(), windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] },
  );
  /** @type {string[]} */ const errors = [];
  child.stderr.on('data', (/** @type {Uint8Array} */ chunk) => {
    errors.push(String(chunk));
  });
  const exited = new Promise((/** @type {(code: string) => void} */ resolve, reject) => {
    child.once('error', reject);
    child.once('close', (code) => {
      resolve(`exit ${String(code)}`);
    });
  });
  const said = () => errors.join('').trim();
  return { child, exited, said };
};

/** `modules`: those that must be ready too. @typedef {{ readonly version: string, readonly revision: string, readonly modules?: readonly string[] }} Want */

/** Why a module of `names` is not ready, by the daemon's own word. @param {unknown} modules @param {readonly string[]} names */
const notReady = (modules, names) => {
  const rows = Array.isArray(modules) ? modules.filter(isRecord) : [];
  return names.flatMap((name) => {
    const row = rows.find((one) => one['name'] === name);
    return row?.['state'] === 'ready' ? [] : [`${name}: ${JSON.stringify(row ?? 'absent')}`];
  });
};

/** @param {string} current @param {string} work @param {Want} want */
const smokeDaemon = async (current, work, want) => {
  const dataDir = join(work, 'data');
  const port = await freePort();
  const clock = createClock();
  const client = createDaemonClient({
    dataDir,
    port,
    log: (line) => {
      console.log(line);
    },
    readText: (path) => ({ ok: true, value: readFileSync(path, 'utf8') }),
  });
  const daemon = startDaemon(current, dataDir, port);
  const { exited } = daemon;
  try {
    const status = await Promise.race([readyStatus(client, clock), exited]);
    if (status === null || typeof status === 'string') {
      throw new Error(`the packed daemon is not ready: ${status ?? 'late'}: ${daemon.said()}`);
    }
    const got = `${String(status['version'])} ${String(status['revision'])}`;
    if (got !== `${want.version} ${want.revision}`) {
      throw new Error(
        `the packed daemon says ${got}, the pack is ${want.version} ${want.revision}`,
      );
    }
    const off = notReady(status['modules'], want.modules ?? []);
    if (off.length > 0) {
      throw new Error(`the packed daemon runs without a module of its own: ${off.join('; ')}`);
    }
    console.log(`smoke: the packed daemon is ready on port ${String(port)}: ${got}`);
    await client.shutdown();
    const giveUp = clock.after(EXIT_WITHIN_MS, () => {
      daemon.child.kill();
    });
    const end = await exited;
    giveUp();
    if (end !== 'exit 0') {
      throw new Error(`the packed daemon did not stop cleanly: ${end}: ${daemon.said()}`);
    }
    console.log('smoke: POST /shutdown, exit 0');
  } finally {
    daemon.child.kill();
    await exited;
  }
};

/** Stands in for main.js, so even a broken entry starts no overlay: it loads the three addons and writes what it saw. @param {string} seen */
const stubMain = (seen) => `const { app } = require('electron');
let addons = 'loaded';
try {
  require('uiohook-napi');
  require('electron-overlay-window');
  require('koffi');
} catch (error) {
  addons = String(error);
}
const saw = { cwd: process.cwd(), version: app.getVersion(), addons };
require('node:fs').writeFileSync(${JSON.stringify(seen)}, JSON.stringify(saw));
app.exit(0);
`;

/**
 * R11 on the real exe: Velopack's argument must leave the main module unrun; a plain start must run it, outside the
 * install folder, under the one version, with the overlay's three addons loading beside it.
 * @param {string} current @param {string} work @param {string} version
 */
const smokeEntry = (current, work, version) => {
  const seen = join(work, 'main-ran.json');
  writeFileSync(seen, '{}');
  const mainJs = join(current, 'resources', 'app', 'dist', 'main.js');
  const kept = join(work, 'main.js');
  copyFileSync(mainJs, kept);
  writeFileSync(mainJs, stubMain(seen));
  const exe = join(current, MAIN_EXE);
  const profile = `--user-data-dir=${join(work, 'profile')}`;
  try {
    // Velopack and a shortcut start it inside the install folder: a program that stayed there would lock the folder.
    run('the install hook', [exe, '--veloapp-install', version, profile], { cwd: current });
    if (readFileSync(seen, 'utf8') !== '{}') {
      throw new Error('the install hook ran the main module');
    }
    run('the entry', [exe, profile], { cwd: current });
  } finally {
    // The user's own copy is installed from this very folder (S38 R20).
    copyFileSync(kept, mainJs);
  }
  const main = readRecord(seen);
  const { cwd, addons } = main;
  const inside = [work, current].some((dir) => String(cwd).startsWith(dir));
  if (main['version'] !== version || addons !== 'loaded' || inside) {
    throw new Error(`the entry did not hand over to the main module: ${JSON.stringify(main)}`);
  }
  console.log(
    'smoke: the install hook opens nothing, a plain start runs main.js, its three addons load',
  );
};

/**
 * Every check of the packed program that needs no window, over a folder of it. `work`: a temporary folder of the caller.
 * @param {string} current @param {string} work @param {Want} want @public
 */
export const smokeFolder = async (current, work, want) => {
  const node = join(current, 'bin', 'exile-workbench-daemon.exe');
  const daemon = join(current, 'daemon');
  const probe = run('the native modules', [node, PROBE, daemon, join(work, 'probe.db')]);
  console.log(`smoke: ${probe.stdout.trim().replaceAll(/\r?\n/gu, ', ')}`);
  // No arguments: the program answers its own refusal, exit 2, and touches nothing.
  const backup = run('ew-backup.exe', [join(daemon, 'ew-backup.exe')], { want: 2 });
  if (!backup.stderr.includes('backup.bad_args')) {
    throw new Error(`ew-backup.exe answered something else: ${backup.stderr.trim()}`);
  }
  await smokeDaemon(current, work, want);
  smokeEntry(current, work, want.version);
  // Last: on a PC that cannot run it the pack says so only after everything else passed.
  smokeVision(daemon);
};

/** Runs `go` over a temporary folder of its own, removed after it. @param {(work: string) => Promise<void>} go @public */
export const inTemporaryFolder = async (go) => {
  const own = mkdtempSync(join(tmpdir(), 'ew-smoke-'));
  try {
    await go(own);
  } finally {
    rmSync(own, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
  }
};

/**
 * @param {{ readonly zip: string } & Want} job
 * The unpacked copy lives in the system's temporary folder: under the checkout its node_modules would hide a missing one.
 */
export const smoke = async ({ zip, ...want }) =>
  inTemporaryFolder(async (own) => smokeFolder(unpack(zip, own), own, want));
