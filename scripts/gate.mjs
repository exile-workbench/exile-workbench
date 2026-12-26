// pnpm gate (S7 R18, R19, TS-TOOL-1): one command, exit 0 pass, 1 fail, 2 did not run. It selects by ADR-0008's two layers, runs every leg and never reads a crash as green.
/* eslint-disable max-lines -- Task 10 owns one gate file; the legs move to scripts/gate/<leg>.mjs when the next leg lands (plans README: a new gate leg) */
// Usage: node scripts/gate.mjs [--root <repo>] [--affected-ceiling-ms <n>] [--full-ceiling-ms <n>]. It takes no file list (TS-TEST-12).
// node scripts/gate.mjs --static [--root <repo>] runs the whole repo's checks alone: its verdict is never the gate's.
// By hand both take --before-install, and --again for a commit already green (landing/before-install.mjs). While you work: pnpm t.
// eslint-disable-next-line no-restricted-imports -- the gate is the one CLI that starts the tool legs
import { spawn, spawnSync } from 'node:child_process';
import { Buffer } from 'node:buffer';
// eslint-disable-next-line no-restricted-imports -- the gate reads the workspace manifests and keeps its full-green record
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import process from 'node:process';
// eslint-disable-next-line no-restricted-imports -- the gate's leg timeout: a hung leg is ended and reported as did-not-run
import { clearInterval, clearTimeout, setInterval, setTimeout } from 'node:timers';
import { fileURLToPath, URL } from 'node:url';
import { parseArgs as parseCli } from 'node:util';
import { runAllTrigger, RUN_ALL_TRIGGERS } from '../packages/config/testing/budget-reporter.ts';
import {
  CALIBRATION_ENV,
  calibrationProblem,
  LEG_TIMEOUT_MS,
  measureCalibration,
  POB_ENGINE_ENV,
  runCeilings,
  TIMEOUT_FACTOR_ENV,
  timeoutScale,
} from '../packages/config/testing/calibration.ts';
import { FIXTURE_READERS, nativeIncludes, resolveCargo, runCargoLegs } from './cargo-legs.mjs';
import {
  gameRunningNote,
  probeGame as probeWith,
  refusedGames,
} from '../packages/config/testing/game-processes.ts';
import { beforeInstall } from './landing/before-install.mjs';
import { isCorePatch, patchReaders } from './landing/readers.mjs';
import { asRecord, loadRepo, PLANTED } from './landing/repo.mjs';
import { atMost } from './lib/at-most.mjs';
import { lintParts, lintRunOf } from './lint-parts.mjs';
import { isOwnLegTest, OWN_LEG_PROJECTS } from './own-leg-tests.mjs';
import { STORE_LEGS } from './store-legs.mjs';

/** @typedef {{ code: number | null, signal: string | null, error: string | undefined, stdout: string, stderr: string }} Run */
/** @typedef {'PASS' | 'WARN' | 'FAIL' | 'SKIP' | 'DID-NOT-RUN'} Status */
/** @typedef {{ leg: string, status: Status, ms: number, detail: string[] }} Leg */
/** @typedef {{ recordPath: string, base: string | undefined, touched: string[], changed: string[], trigger: string | undefined, full: boolean }} Selection */
/** @typedef {{ dir: string, name: string, uses: string[] }} Workspace */
/** `watch`: asked every `watchEveryMs` while the process runs, a reason ends it. @typedef {string | { cwd: string, env?: Record<string, string | undefined> | undefined, limitMs?: number, watch?: () => Promise<string | undefined>, watchEveryMs?: number }} Where */
/** @typedef {{ ms: number | undefined, line: string }} Calibration */
/** @typedef {import('../packages/config/testing/game-processes.ts').GameProbe} GameProbe */
/** @typedef {import('../packages/config/testing/calibration.ts').TimeoutScale} TimeoutScale */
/** @typedef {{ parseConfigFileTextToJson: (name: string, text: string) => { config?: unknown, error?: { messageText: unknown } } }} TsJsonc */

/** The file, under the git dir, holding the last commit the whole gate passed on (TS-TEST-21). */
export const GREEN_RECORD = 'ew-gate-green';

const TOOLS_ROOT = fileURLToPath(new URL('../', import.meta.url));
/** @param {string} rel */
const tool = (rel) => join(TOOLS_ROOT, 'node_modules', rel);
const TOOLS = Object.freeze({
  tsc: tool('typescript/bin/tsc'),
  eslint: tool('eslint/bin/eslint.js'),
  prettier: tool('prettier/bin/prettier.cjs'),
  depcruise: tool('dependency-cruiser/bin/dependency-cruiser.mjs'),
  knip: tool('knip/bin/knip.js'),
  vitest: tool('vitest/vitest.mjs'),
});
const TAIL_LINES = 60;
// The whole-repo typed lint in one process held every tsconfig's program: 09.12.2026 it peaked at 4.16 GB without
// apps/browser-ext (passing at the edge of node's default heap) and died near 4.25 GB with it; at 8192 MB it passed at
// a 4.82 GB peak in 110 s. Its parts (lint-parts.mjs) hold less each. The built .output/.wxt folders were not the cause (already ignored; moving them out changed nothing).
const ESLINT_HEAP = '--max-old-space-size=8192';
const TASKKILL = 'C:\\Windows\\System32\\taskkill.exe';
const DNR = 'DID-NOT-RUN';

// eslint-disable-next-line no-restricted-properties -- the gate's own wall time is what R19's ceiling measures
export const nowMs = () => performance.now();
// eslint-disable-next-line no-restricted-properties -- a vitest child inherits it, CARGO and USERPROFILE name the cargo to run (S9 R46), a run on another machine is marked in it
const ENV = process.env;

/** The wall clock, for a record read by another run. */
export const wallMs = () => performance.timeOrigin + nowMs();
const WATCH_EVERY_MS = 15_000;

/** @param {import('node:child_process').ChildProcess} child */
const killTree = (child) => {
  if (child.pid === undefined || child.exitCode !== null) {
    return;
  }
  if (process.platform === 'win32') {
    spawnSync(TASKKILL, ['/F', '/T', '/PID', String(child.pid)], {
      windowsHide: true,
      stdio: 'ignore',
    });
    return;
  }
  child.kill('SIGKILL');
};

/**
 * Runs one process to its end, windowless. A spawn error or a timeout comes back in `error`.
 * `where` is the cwd, or the cwd, the child's whole environment and its own time limit.
 * @param {string} cmd @param {readonly string[]} args @param {Where} where @returns {Promise<Run>}
 */
export const run = async (cmd, args, where) =>
  new Promise((done) => {
    const {
      cwd,
      env,
      limitMs = LEG_TIMEOUT_MS,
      watch,
      watchEveryMs = WATCH_EVERY_MS,
    } = typeof where === 'string' ? { cwd: where } : where;
    const child = spawn(cmd, args, {
      cwd,
      env,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    /** @type {Buffer[]} */ const out = [];
    /** @type {Buffer[]} */ const err = [];
    child.stdout.on('data', (/** @type {Buffer} */ c) => out.push(c));
    child.stderr.on('data', (/** @type {Buffer} */ c) => err.push(c));
    /** @type {string | undefined} */ let error;
    const timer = setTimeout(() => {
      error = `timed out after ${String(limitMs)} ms`;
      killTree(child);
    }, limitMs);
    const stop = (/** @type {string} */ why) => {
      error ??= `stopped: ${why}`;
      killTree(child);
    };
    const look = setInterval(() => {
      watch?.().then(
        (why) => {
          if (why !== undefined) {
            stop(why);
          }
        },
        (/** @type {unknown} */ e) => {
          stop(`its watch threw: ${messageOf(e)}`);
        },
      );
    }, watchEveryMs);
    child.once('error', (e) => {
      error = `spawn failed: ${e.message}`;
    });
    child.once('close', (code, signal) => {
      clearTimeout(timer);
      clearInterval(look);
      const decode = (/** @type {Buffer[]} */ chunks) => Buffer.concat(chunks).toString('utf8');
      done({ code, signal, error, stdout: decode(out), stderr: decode(err) });
    });
  });

/** A node runner with `nodeFlags` (node's own flags) before the script. @param {readonly string[]} nodeFlags */
const nodeWith =
  (nodeFlags) =>
  /** @param {string} script @param {readonly string[]} args @param {Where} where @returns {Promise<Run>} */
  async (script, args, where) =>
    existsSync(script)
      ? run(process.execPath, [...nodeFlags, script, ...args], where)
      : { code: null, signal: null, error: `tool missing: ${script}`, stdout: '', stderr: '' };

const node = nodeWith([]);

/** One vitest command. @param {readonly string[]} args @param {Where} where */
export const runVitest = async (args, where) => node(TOOLS.vitest, args, where);

/** A run's last lines, and why it failed to run. @param {Run} r */
export const tailOf = (r) =>
  [r.stdout, r.stderr, r.error ?? ''].join('\n').trimEnd().split('\n').slice(-TAIL_LINES);

/** @param {string} name @param {Status} status @param {number} ms @returns {Leg} */
const leg = (name, status, ms) => ({ leg: name, status, ms: Math.round(ms), detail: [] });
/** @param {Leg} l @param {readonly string[]} detail @returns {Leg} */
const withDetail = (l, detail) => ({ ...l, detail: [...l.detail, ...detail] });
/** @param {string} name @param {number} ms @param {string} why */
const didNotRun = (name, ms, why) => withDetail(leg(name, DNR, ms), [why]);

/**
 * Maps a tool's exit to a leg status. `fail` = the exit codes meaning "ran and found something".
 * Any other exit, a signal, a spawn error or a timeout is did-not-run, never PASS or FAIL.
 * @param {Run} r @param {readonly number[]} fail @returns {Status}
 */
export const classifyExit = (r, fail) => {
  if (r.error !== undefined || r.signal !== null || r.code === null) {
    return DNR;
  }
  if (r.code === 0) {
    return 'PASS';
  }
  return fail.includes(r.code) ? 'FAIL' : DNR;
};

/** @param {string} name @param {number} start @param {Run} r @returns {Leg} */
export const exitLeg = (name, start, r) => {
  const status = classifyExit(r, [1]);
  const base = leg(name, status, nowMs() - start);
  if (status === DNR) {
    return withDetail(base, [`exit ${String(r.code)}`, ...tailOf(r)]);
  }
  return status === 'FAIL' ? withDetail(base, tailOf(r)) : base;
};

/**
 * Reads depcruise's `err` report. Its exit is the violation count, so the count line decides "it ran":
 * no count line = did not run, any `error <rule>: <from> → <to>` line or a non-zero exit = FAIL.
 * @param {Run} r @returns {{ status: Status, violations: string[] }}
 */
const parseDepcruise = (r) => {
  const all = r.stdout.split('\n').map((l) => l.trim());
  const ran = all.some((l) => / modules, \d+ dependencies cruised/u.test(l));
  if (r.error !== undefined || !ran) {
    return { status: DNR, violations: [] };
  }
  const violations = all.filter((l) => l.startsWith('error '));
  return { status: violations.length > 0 || r.code !== 0 ? 'FAIL' : 'PASS', violations };
};

/** @param {string} text */
const lines = (text) =>
  text
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l !== '');

/** A `git -z` listing. @param {string} text */
const nulList = (text) => text.split('\0').filter((p) => p !== '');

/** @param {string} root @param {readonly string[]} args */
export const git = async (root, args) => {
  const r = await run('git', ['-C', root, ...args], root);
  if (r.error !== undefined || r.code !== 0) {
    throw new Error(`git ${args.join(' ')} failed: ${r.error ?? r.stderr.trim()}`);
  }
  return r.stdout;
};

/** @param {string} root @param {string} dir @returns {Workspace} */
const readWorkspace = (root, dir) => {
  // eslint-disable-next-line no-restricted-properties -- a workspace package.json, only its name and dependency keys are read
  const pkg = asRecord(JSON.parse(readFileSync(join(root, dir, 'package.json'), 'utf8')));
  const deps = { ...asRecord(pkg['dependencies']), ...asRecord(pkg['devDependencies']) };
  const uses = Object.keys(deps).filter((d) => String(deps[d]).startsWith('workspace:'));
  return { dir, name: String(pkg['name']), uses };
};

/** apps/*, packages/* and tools/* holding a package.json. @param {string} root @returns {Workspace[]} */
export const workspaces = (root) =>
  ['apps', 'packages', 'tools'].flatMap((group) =>
    existsSync(join(root, group))
      ? readdirSync(join(root, group))
          .map((name) => `${group}/${name}`)
          .filter((dir) => existsSync(join(root, dir, 'package.json')))
          .map((dir) => readWorkspace(root, dir))
      : [],
  );

// What a patch in a daemon core changes: no file of theirs is touched, the core they build and run is.
const CORE_WORKSPACES = Object.freeze(['apps/daemon', 'packages/game-data']);

/**
 * Layer 1 (ADR-0008): the changed workspaces plus every dependent, transitively.
 * @param {readonly Workspace[]} all @param {Selection} sel
 */
export const affectedWorkspaces = (all, sel) => {
  if (sel.full) {
    return [...all];
  }
  const patched = sel.touched.some((f) => isCorePatch(f)) ? CORE_WORKSPACES : [];
  const hit = new Set(
    all
      .filter((w) => patched.includes(w.dir) || sel.touched.some((f) => f.startsWith(`${w.dir}/`)))
      .map((w) => w.name),
  );
  for (let size = -1; size !== hit.size;) {
    size = hit.size;
    all.filter((w) => w.uses.some((u) => hit.has(u))).forEach((w) => hit.add(w.name));
  }
  return all.filter((w) => hit.has(w.name));
};

// Exact folder names, never substrings. Root-only: vendor/ holds the submodules, .build/ the overlay build's patched copies.
// .output/ and .wxt/: WXT's build output and generated types, the extension build leg rewrites them while tsc runs.
const SKIP_DIRS = Object.freeze([
  'node_modules',
  'dist',
  '.git',
  'fixtures',
  'coverage',
  '.output',
  '.wxt',
]);
// native/: the Rust crate (S9 R47), its target/ holds the build tree. private/: a nested repo with its own gate.
const SKIP_ROOT_DIRS = Object.freeze(['vendor', '.build', 'native', 'private']);
// Gitignored build output: APT's unpacked tree carries its own tsconfigs (a .vue renderer), never ours to check.
const SKIP_PATHS = Object.freeze(['packages/game-data/generated']);
/** @param {string} root @param {string} dir @returns {string[]} */
export const findTsconfigs = (root, dir) =>
  readdirSync(join(root, dir))
    .filter((name) => !SKIP_DIRS.includes(name) && !(dir === '' && SKIP_ROOT_DIRS.includes(name)))
    .flatMap((name) => {
      const rel = dir === '' ? name : `${dir}/${name}`;
      if (SKIP_PATHS.includes(rel)) {
        return [];
      }
      if (statSync(join(root, rel)).isDirectory()) {
        return findTsconfigs(root, rel);
      }
      return name === 'tsconfig.json' ? [rel] : [];
    });

/**
 * What changed since the last full-green commit. No record, or a commit git does not know, = a full run. The landing check
 * names its own base (ADR-0008), a commit it has already resolved.
 * @param {string} root @param {string} [given] @returns {Promise<Selection>}
 */
export const select = async (root, given) => {
  const recordPath = resolve(
    root,
    (await git(root, ['rev-parse', '--git-path', GREEN_RECORD])).trim(),
  );
  const held = existsSync(recordPath) ? readFileSync(recordPath, 'utf8').trim() : '';
  const recorded = given ?? held;
  const probe = await run('git', ['-C', root, 'cat-file', '-e', `${recorded}^{commit}`], root);
  const base = recorded !== '' && probe.code === 0 ? recorded : undefined;
  // -z: paths verbatim, never C-quoted (non-ASCII). --no-renames: a move lists its old path too.
  const untracked = nulList(await git(root, ['ls-files', '-z', '--others', '--exclude-standard']));
  const listed = nulList(
    await git(
      root,
      base === undefined
        ? ['ls-files', '-z', '--cached']
        : ['diff', '--name-only', '--no-renames', '-z', base],
    ),
  );
  const touched = [...new Set([...listed, ...untracked])];
  const changed = touched.filter((f) => existsSync(join(root, f)));
  return selectionOf({ recordPath, base, touched, changed });
};

/**
 * A deleted file still marks its workspace and a trigger, the file legs get only the files on disk (`changed`).
 * @param {Pick<Selection, 'recordPath' | 'base' | 'touched' | 'changed'>} seen @returns {Selection}
 */
export const selectionOf = (seen) => {
  const trigger =
    seen.base === undefined
      ? undefined
      : seen.touched.find((f) => runAllTrigger(f, RUN_ALL_TRIGGERS) !== undefined);
  return { ...seen, trigger, full: seen.base === undefined || trigger !== undefined };
};

/** What ESLint and Prettier are handed: the whole tree on a full run, else the changed files. @param {Selection} sel */
export const checkedFiles = (sel) =>
  sel.full
    ? { lint: ['.'], format: ['.'] }
    : { lint: sel.changed.filter((f) => CODE.test(f)), format: sel.changed };

/** What ESLint and the type check read. */
export const CODE = /\.(?:ts|mts|cts|js|mjs|cjs|vue)$/u;

/** @param {string} root @param {Selection} sel @param {readonly Workspace[]} affected @returns {string[]} */
const typecheckConfigs = (root, sel, affected) => {
  const rootConfig = existsSync(join(root, 'tsconfig.json')) ? ['tsconfig.json'] : [];
  return sel.full
    ? findTsconfigs(root, '')
    : [...rootConfig, ...affected.flatMap((w) => findTsconfigs(root, w.dir))];
};

// D25: only an explicit `extends` of this repo's vue base goes to vue-tsc (default-deny), every other config stays on tsc.
const VUE_BASE_FILE = 'packages/config/tsconfig/vue.json';
const VUE_BASE_SPECIFIER = '@exile-workbench/config/tsconfig/vue.json';
/** @param {string} root @param {string} config @param {string} base */
const isVueBase = (root, config, base) => {
  const norm = base.replaceAll('\\', '/');
  if (norm === VUE_BASE_SPECIFIER) {
    return true;
  }
  const relative = norm.startsWith('./') || norm.startsWith('../');
  return (
    (relative || isAbsolute(norm)) &&
    resolve(root, dirname(config), norm) === resolve(root, VUE_BASE_FILE)
  );
};

/** @param {string} root @param {string} config @returns {Record<string, unknown>} */
const readTsconfig = (root, config) => {
  // A tsconfig is JSONC. TS 7 ships no JS API, so the TS 6 that packages/config aliases reads it. Unreadable = the gate did not run.
  /** @type {unknown} */
  const loaded = createRequire(join(TOOLS_ROOT, 'packages', 'config', 'package.json'))(
    'typescript',
  );
  const ts = /** @type {TsJsonc} */ (loaded);
  const read = ts.parseConfigFileTextToJson(config, readFileSync(join(root, config), 'utf8'));
  if (read.error !== undefined) {
    throw new Error(`${config} is not readable: ${String(read.error.messageText)}`);
  }
  return asRecord(read.config);
};

/** @param {unknown} v @returns {unknown[]} */
const listOf = (v) => (Array.isArray(v) ? v : [v]);

/**
 * Splits the configs between the two type-check legs, each to exactly one. `vueOnTsc` = the tsc ones whose
 * `include` names .vue files (an indirect extends of the vue base): plain tsc would check none of them.
 * @param {string} root @param {readonly string[]} configs
 */
export const routeTsconfigs = (root, configs) => {
  const read = configs.map((c) => readTsconfig(root, c));
  const vue = configs.map((c, i) =>
    listOf(read[i]?.['extends']).some((b) => typeof b === 'string' && isVueBase(root, c, b)),
  );
  const namesVue = (/** @type {number} */ i) =>
    listOf(read[i]?.['include']).some((p) => typeof p === 'string' && p.includes('.vue'));
  return {
    tsc: configs.filter((_, i) => vue[i] !== true),
    vue: configs.filter((_, i) => vue[i] === true),
    vueOnTsc: configs.filter((_, i) => vue[i] !== true && namesVue(i)),
  };
};

// The whole tree has 19 configs: all at once they stood 6 GB on top of ESLint, six at once still 4 to 5 (25.12.2026).
const CHECKERS_AT_ONCE = 3;

/**
 * Runs one checker per config. Exit 0 = clean, an `error TS` line = found errors, anything else = did not run.
 * @param {string} name @param {readonly string[]} configs @param {(config: string) => Promise<Run>} check @returns {Promise<Leg>}
 */
const typecheck = async (name, configs, check) => {
  const start = nowMs();
  const runs = await atMost(CHECKERS_AT_ONCE, configs, check);
  const ms = nowMs() - start;
  const bad = runs.flatMap((r, i) => (r.code === 0 ? [] : [{ r, c: configs[i] ?? '' }]));
  // tsc and vue-tsc answer 1 or 2 when they found errors: no "error TS" line means they never checked.
  const crashed = bad.find(({ r }) => r.error !== undefined || !/error TS\d+/u.test(r.stdout));
  if (crashed !== undefined) {
    return withDetail(
      didNotRun(name, ms, `${name} -p ${crashed.c} exit ${String(crashed.r.code)}`),
      tailOf(crashed.r),
    );
  }
  return bad.length === 0
    ? withDetail(leg(name, 'PASS', ms), [`${String(configs.length)} tsconfig files`])
    : withDetail(
        leg(name, 'FAIL', ms),
        bad.flatMap(({ r }) => tailOf(r)),
      );
};

/** `all` = every config found, `configs` = the ones routed to tsc, `vueOnTsc` = those naming .vue files. @param {string} root @param {Selection} sel @param {{ all: readonly string[], configs: readonly string[], vueOnTsc: readonly string[] }} found @returns {Promise<Leg>} */
export const tscLeg = async (root, sel, { all, configs, vueOnTsc }) => {
  if (all.length === 0 && sel.full) {
    return didNotRun('tsc', 0, 'a full run found no tsconfig.json');
  }
  if (vueOnTsc.length > 0) {
    return withDetail(
      leg('tsc', DNR, 0),
      vueOnTsc.map((c) => `${c} includes .vue files but does not extend ${VUE_BASE_FILE}`),
    );
  }
  if (all.length === 0) {
    return withDetail(leg('tsc', 'SKIP', 0), ['no tsconfig.json in the affected set']);
  }
  if (configs.length === 0) {
    return withDetail(leg('tsc', 'SKIP', 0), ['every tsconfig goes to vue-tsc']);
  }
  return typecheck('tsc', configs, async (c) => node(TOOLS.tsc, ['--noEmit', '-p', c], root));
};

/**
 * The vue-tsc a config's own package installs, as `pnpm -C <dir> exec vue-tsc` finds it: the nearest
 * node_modules up to the root. None = the would-be path, which `node` reports as a missing tool.
 * @param {string} root @param {string} config
 */
const vueTscFor = (root, config) => {
  const parts = config.split('/').slice(0, -1);
  const dirs = [...parts.map((_, i) => parts.slice(0, parts.length - i).join('/')), ''];
  const paths = dirs.map((d) => join(root, d, 'node_modules', 'vue-tsc', 'bin', 'vue-tsc.js'));
  return paths.find((p) => existsSync(p)) ?? paths[0] ?? '';
};

/**
 * D25: `vue-tsc --noEmit -p` for each tsconfig that extends tsconfig/vue.json. None = SKIP with a line
 * (a tree with no Vue app is legitimate). An unresolvable vue-tsc = did not run.
 * @param {string} root @param {readonly string[]} configs @returns {Promise<Leg>}
 */
export const vueTscLeg = async (root, configs) => {
  if (configs.length === 0) {
    return withDetail(leg('vue-tsc', 'SKIP', 0), ['no tsconfig extends tsconfig/vue.json']);
  }
  return typecheck('vue-tsc', configs, async (c) =>
    node(vueTscFor(root, c), ['--noEmit', '-p', c], root),
  );
};

/** @param {string} name @param {readonly string[]} files @param {(files: readonly string[]) => Promise<Run>} start1 */
const fileLeg = async (name, files, start1) => {
  if (files.length === 0) {
    return withDetail(leg(name, 'SKIP', 0), ['no changed file for this leg']);
  }
  const start = nowMs();
  return exitLeg(name, start, await start1(files));
};

/** @param {string} root @returns {Promise<Leg>} */
const depcruiseLeg = async (root) => {
  const config = 'packages/config/depcruise.cjs';
  if (!existsSync(join(root, config))) {
    return didNotRun('depcruise', 0, `config missing: ${config}`);
  }
  const start = nowMs();
  // `.`, never `packages` alone: apps/ holds the module rules' subject.
  const r = await node(TOOLS.depcruise, ['--config', config, '--output-type', 'err', '.'], root);
  const { status, violations } = parseDepcruise(r);
  const base = leg('depcruise', status, nowMs() - start);
  if (status === DNR) {
    return withDetail(base, [`no cruise summary, exit ${String(r.code)}`, ...tailOf(r)]);
  }
  return status === 'FAIL' ? withDetail(base, [...violations, ...tailOf(r)]) : base;
};

/** TS-SHAPE-24: jscpd against the committed baseline, its exit already 0/1/2 (scripts/duplication-scan.mjs). @param {string} root @returns {Promise<Leg>} */
const duplicationLeg = async (root) => {
  const start = nowMs();
  return exitLeg(
    'duplication-scan',
    start,
    await node(join(TOOLS_ROOT, 'scripts', 'duplication-scan.mjs'), ['--root', root], root),
  );
};

/** @param {string} root @returns {Promise<Leg>} */
const knipLeg = async (root) => {
  const config = 'packages/config/knip.json';
  if (!existsSync(join(root, config))) {
    return didNotRun('knip', 0, `config missing: ${config}`);
  }
  const start = nowMs();
  return exitLeg(
    'knip',
    start,
    await node(TOOLS.knip, ['--config', config, '--no-progress'], root),
  );
};

/**
 * A store leg's status (S5 R4, R5): its exit as `classifyExit` reads it, but only when the script's own
 * summary line names that exit. A crash before the summary (node's own exit 1) is did-not-run.
 * @param {import('./store-legs.mjs').StoreLeg} def @param {Run} r @returns {Status}
 */
export const storeLegStatus = (def, r) => {
  const status = classifyExit(r, [1]);
  return status !== DNR && def.summary.exec(r.stdout)?.[1] !== String(r.code) ? DNR : status;
};

/** @param {string} root @param {import('./store-legs.mjs').StoreLeg} def @returns {Promise<Leg>} */
const storeLeg = async (root, def) => {
  if (!existsSync(join(root, def.needs))) {
    return withDetail(leg(def.leg, 'SKIP', 0), [`no ${def.needs} in this tree`]);
  }
  const start = nowMs();
  const r = await node(join(root, def.script), def.args, root);
  const status = storeLegStatus(def, r);
  const base = leg(def.leg, status, nowMs() - start);
  if (status === DNR) {
    return withDetail(base, [
      `exit ${String(r.code)}, summary line missing or not matching`,
      ...tailOf(r),
    ]);
  }
  return status === 'FAIL' ? withDetail(base, tailOf(r)) : base;
};

/** An absolute path as the repo names it, with forward slashes; one outside `root` stays whole. @param {string} root */
export const repoPath = (root) => {
  const norm = root.replaceAll('\\', '/');
  const prefix = norm.endsWith('/') ? norm : `${norm}/`;
  return (/** @type {string} */ path) => {
    const f = path.replaceAll('\\', '/');
    return f.startsWith(prefix) ? f.slice(prefix.length) : f;
  };
};

/** @param {string} root @param {readonly string[]} extra @returns {Promise<string[]>} */
export const listTests = async (root, extra) => {
  return testsListed(
    root,
    await node(TOOLS.vitest, ['list', '--filesOnly', '--json', ...extra], root),
  );
};

/** The files of a `vitest list`; one that failed throws, as it names none. @param {string} root @param {Run} r @returns {string[]} */
export const testsListed = (root, r) => {
  if (r.code !== 0 || r.error !== undefined) {
    throw new Error(`vitest list exit ${String(r.code)}: ${tailOf(r).join(' | ')}`);
  }
  // eslint-disable-next-line no-restricted-properties -- vitest list's own report, read entry by entry
  const raw = /** @type {unknown} */ (JSON.parse(r.stdout.slice(r.stdout.indexOf('['))));
  return (Array.isArray(raw) ? raw : [])
    .map((e) => String(asRecord(e)['file']))
    .map(repoPath(root));
};

/**
 * Layer 2 (ADR-0008): vitest --changed over the recorded graph. "N of M test files, and why each".
 * @param {string} root @param {Selection} sel
 */
const selectTests = async (root, sel) => {
  const all = await listTests(root, []);
  if (sel.base === undefined || sel.trigger !== undefined) {
    const why =
      sel.trigger === undefined ? 'no full-green base recorded' : `run-all trigger ${sel.trigger}`;
    return { all, picked: all.map((f) => ({ f, why })) };
  }
  const changed = await listTests(root, ['--changed', sel.base]);
  const why = (/** @type {string} */ f) =>
    sel.changed.includes(f)
      ? 'changed'
      : 'vitest --changed: imports a changed file or has no import record';
  // A patch is read by path: vitest's graph sees none of its readers.
  const patches = sel.touched.filter((f) => f.startsWith('patches/'));
  const readers = patches.length === 0 ? [] : patchReaders(await loadRepo(root, git), patches);
  const unseen = readers.filter(({ f }) => all.includes(f) && !changed.includes(f));
  return { all, picked: [...changed.map((f) => ({ f, why: why(f) })), ...unseen] };
};

/** The reporter's `test: FAIL <file>` lines. @param {readonly string[]} out */
const failedFiles = (out) =>
  out.filter((l) => l.startsWith('test: FAIL ')).map((l) => l.slice('test: FAIL '.length));

/** The reporter's `test: WHY <file> <cause>` lines of one file. @param {readonly string[]} out @param {string} file */
const causesOf = (out, file) => {
  const prefix = `test: WHY ${file} `;
  return out.filter((l) => l.startsWith(prefix)).map((l) => l.slice(prefix.length));
};

/** vitest's own words for an error in no test: in its summary, or while it closed. Beside a red file the exit alone hides one. @param {Run} r @param {readonly string[]} out */
const hasErrorInNoTest = (r, out) =>
  out.some((l) => /^Errors\s+\d+ errors?$/u.test(l)) || r.stderr.includes('error during close');

/** @param {{ out: readonly string[], picked: readonly string[], r: Run, ms: number }} run1 @returns {Leg[]} */
const judgeRun = ({ out, picked, r, ms }) => {
  const failed = failedFiles(out);
  const why = (/** @type {string} */ f) => {
    const causes = causesOf(out, f);
    return causes.length > 0 ? ` (${causes.join('; ')})` : '';
  };
  const selectorBugs = failed
    .filter((f) => !picked.includes(f))
    .map((f) => `selector bug: ${f} failed outside the affected set`);
  const overBudget = out.filter((l) => l.startsWith('budget: FAIL '));
  // Wall time warns, never fails: a throttled machine is not a defect. A missing @layer header still fails.
  const timeLines = overBudget.filter((l) => / ms over the \w+ budget of \d+ ms$/u.test(l));
  const structural = overBudget.filter((l) => !timeLines.includes(l));
  /** @type {Status} */ let budgetStatus = timeLines.length > 0 ? 'WARN' : 'PASS';
  if (structural.length > 0) {
    budgetStatus = 'FAIL';
  }
  // The reporter exits 1 only for a structural line, so any other non-zero exit (an unhandled error) is a test failure.
  const testsFailed = failed.length > 0 || (r.code !== 0 && structural.length === 0);
  const vitest = testsFailed
    ? withDetail(leg('vitest', 'FAIL', ms), [
        ...failed.map((f) => `FAIL ${f}${why(f)}`),
        ...selectorBugs,
        ...tailOf(r),
      ])
    : leg('vitest', 'PASS', ms);
  // The reporter's own calibration line names the ceilings it judged by.
  const ceilingsLine = out.filter((l) => l.startsWith('budget: calibration '));
  return [
    vitest,
    withDetail(leg('budget-reporter', budgetStatus, ms), [...ceilingsLine, ...overBudget]),
  ];
};

const SUMMARY = /^budget: (\d+) files checked/u;
const SKIPPED_FILE = /^test: SKIP (\S+) (\d+)$/u;

/**
 * Times the fixed workload, or takes `--calibration-ms`. A throw or an unusable value is no
 * calibration: the line says why, the ceilings stay fixed, the gate goes on (time never fails it).
 * @param {string | undefined} given @param {() => number} measure @returns {Calibration}
 */
export const calibrate = (given, measure = () => measureCalibration(nowMs)) => {
  /** @type {string | undefined} */ let raw;
  /** @type {string} */ let failure = '';
  try {
    raw = given ?? String(measure());
  } catch (error) {
    failure = messageOf(error);
  }
  if (raw === undefined) {
    return { ms: undefined, line: `gate: calibration failed (${failure}), fixed ceilings` };
  }
  const problem = calibrationProblem(raw);
  return problem === undefined
    ? { ms: Number(raw), line: `gate: calibration ${raw} ms` }
    : { ms: undefined, line: `gate: calibration "${raw}" unusable (${problem}), fixed ceilings` };
};

/**
 * The vitest child's environment: the gate's own, plus the calibration when there is one and the timeout factor
 * its tests' wall-time bounds scale by (loadScaledMs). Every run before an install and every full run is made of it: PoB itself
 * answers there, and what was kept of it is held to that. @param {Calibration} c @param {TimeoutScale} t
 */
export const vitestEnv = (c, t) => ({
  ...ENV,
  [CALIBRATION_ENV]: c.ms === undefined ? undefined : String(c.ms),
  [TIMEOUT_FACTOR_ENV]: String(t.factor),
  [POB_ENGINE_ENV]: 'real',
  // 24.12.2026: the scheduled run came in colour, so its skip count read 0 and no such run could be green.
  NO_COLOR: '1',
  FORCE_COLOR: undefined,
});

/**
 * S9 R47: the main vitest leg's pick. The budget and native tests leave it (their own legs run them), and every
 * reader of a touched fixture folder joins it: a JSON file read at run time is invisible to --changed.
 * @param {readonly { f: string, why: string }[]} picked @param {readonly string[]} touched
 * @returns {{ f: string, why: string }[]}
 */
export const mainVitestPick = (picked, touched) => {
  const kept = picked.filter((p) => !isOwnLegTest(p.f));
  const readers = Object.entries(FIXTURE_READERS)
    .filter(([dir]) => touched.some((t) => t.replaceAll('\\', '/').startsWith(dir)))
    .flatMap(([, files]) => files);
  const added = [...new Set(readers)]
    .filter((f) => !kept.some((p) => p.f === f))
    .map((f) => ({ f, why: 'reads a changed fixture' }));
  return [...kept, ...added];
};

/** @param {string} root @param {Record<string, string | undefined>} [env] the gate's vitest environment @returns {Promise<Run>} */
const runBudgetTests = async (root, env) =>
  node(
    TOOLS.vitest,
    ['run', 'apps/daemon/test/budget'],
    env === undefined ? root : { cwd: root, env },
  );

/**
 * The main vitest run: the budget tests have their own leg, the native tests theirs (S9 R47). They sit in projects of their own
 * (OWN_LEG_PROJECTS), so the main run leaves those out: a CLI --exclude never reached a project. Negated filters,
 * never a list of names: a config with no projects (the gate's fixture repos) still runs its root project.
 * @param {readonly string[]} [leftOut]
 */
export const mainVitestArgs = (leftOut = Object.keys(OWN_LEG_PROJECTS)) => [
  'run',
  ...leftOut.flatMap((name) => ['--project', `!${name}`]),
];

/** @param {TimeoutScale} t @public */
export const timeoutArgs = (t) => [
  '--testTimeout',
  String(t.testMs),
  '--hookTimeout',
  String(t.hookMs),
];

/** The main run's command line: the project filter, then the scaled timeouts (R18). @param {TimeoutScale} t @param {readonly string[]} [leftOut] */
export const vitestRunArgs = (t, leftOut) => [...mainVitestArgs(leftOut), ...timeoutArgs(t)];

/**
 * The user's own use of the PC slows the machine, the calibration scales the timeouts.
 * A running game raises the factor; the budget leg probes again later.
 * @param {number | undefined} calibrationMs @param {string} root
 * @param {(root: string) => Promise<GameProbe>} [probe] @returns {Promise<TimeoutScale>}
 */
export const scaledTimeouts = async (calibrationMs, root, probe = gameProbe) =>
  timeoutScale(calibrationMs, await probe(root));

/**
 * Layer 2 once per run: the cargo legs read its pick (a native test it picked runs native-tests), the vitest legs judge it.
 * @typedef {{ ok: true, ms: number, all: string[], picked: { f: string, why: string }[] } | { ok: false, ms: number, error: unknown }} Chosen
 * @param {string} root @param {Selection} sel @returns {Promise<Chosen>}
 */
const chooseTests = async (root, sel) => {
  const start = nowMs();
  try {
    return { ok: true, ...(await selectTests(root, sel)), ms: nowMs() - start };
  } catch (error) {
    // eslint-disable-next-line no-restricted-syntax -- the refusal is ok:false: selection then reads DID-NOT-RUN and native-tests run
    return { ok: false, error, ms: nowMs() - start };
  }
};

/**
 * Audit mode (ADR-0008): the whole suite runs, the selection is only judged.
 * @param {string} root @param {Selection} sel
 * @param {{ chosen: Chosen, timeouts: TimeoutScale, env: Record<string, string | undefined> }} run1 @returns {Promise<Leg[]>}
 */
const vitestLegs = async (root, sel, { chosen, timeouts, env }) => {
  if (!chosen.ok) {
    return selectionCrashed(chosen.error, chosen.ms);
  }
  const start = nowMs() - chosen.ms;
  const all = chosen.all.filter((f) => !isOwnLegTest(f));
  const picked = mainVitestPick(chosen.picked, sel.touched);
  const shown = [
    `${String(picked.length)} of ${String(all.length)} test files, and why each:`,
    ...picked.map((p) => `  ${p.f}: ${p.why}`),
  ];
  const empty = picked.length === 0 && sel.changed.some((f) => CODE.test(f));
  const selection = empty
    ? withDetail(leg('selection', 'FAIL', nowMs() - start), [
        ...shown,
        'a code change selected no test file. Fix: add the test that covers the changed code.',
      ])
    : withDetail(leg('selection', 'PASS', nowMs() - start), shown);
  const ran = await vitestRun(root, {
    args: vitestRunArgs(timeouts),
    env,
    timeouts,
    picked: picked.map((p) => p.f),
  });
  return [selection, ...ran.legs];
};

/**
 * One vitest run read as its two legs. `files`: how many test files its reporter counted, `failed`: the red ones, `skipped`:
 * vitest's count of skipped tests, `skips`: the reporter's, by file. `causes`: why each red file is red, `hasStrayError`: an error in no test.
 * @typedef {{ readonly legs: Leg[], readonly files: number, readonly failed: readonly string[], readonly skipped: number, readonly skips: readonly { readonly file: string, readonly tests: number }[], readonly causes?: Readonly<Record<string, readonly string[]>>, readonly hasStrayError?: boolean }} VitestRun
 * @param {string} root
 * @param {{ args: readonly string[], env: Record<string, string | undefined>, timeouts: TimeoutScale, picked: readonly string[], limitMs?: number }} run1
 * @returns {Promise<VitestRun>}
 */
export const vitestRun = async (
  root,
  { args, env, timeouts, picked, limitMs = LEG_TIMEOUT_MS },
) => {
  const start = nowMs();
  const r = await node(TOOLS.vitest, args, { cwd: root, env, limitMs });
  return readVitest(r, { timeouts, picked, ms: nowMs() - start });
};

/**
 * What a vitest run's exit and output say.
 * @param {Run} r @param {{ readonly timeouts: Pick<TimeoutScale, 'line'>, readonly picked: readonly string[], readonly ms: number }} run1
 * @returns {VitestRun}
 */
export const readVitest = (r, { timeouts, picked, ms }) => {
  // The factor is the vitest leg's first detail line: the `STATUS leg ms` header stays one shape for its readers.
  const tagged = (/** @type {Leg} */ l) =>
    l.leg === 'vitest' ? { ...l, detail: [timeouts.line, ...l.detail] } : l;
  const out = r.stdout.split('\n').map((l) => l.trim());
  const summary = out.map((l) => SUMMARY.exec(l)?.[1]).find((n) => n !== undefined);
  if (classifyExit(r, [1]) === DNR || summary === undefined) {
    const why = `exit ${String(r.code)}, no reporter summary line`;
    const legs = [
      tagged(withDetail(didNotRun('vitest', ms, why), tailOf(r))),
      didNotRun('budget-reporter', ms, why),
    ];
    return { legs, files: 0, failed: [], skipped: 0, skips: [] };
  }
  const failed = failedFiles(out);
  return {
    legs: judgeRun({ out, picked, r, ms }).map(tagged),
    files: Number(summary),
    failed,
    causes: Object.fromEntries(failed.map((file) => [file, causesOf(out, file)])),
    hasStrayError: hasErrorInNoTest(r, out),
    skipped: skippedTests(r.stdout),
    skips: out.flatMap((l) => {
      const [, file = '', tests = ''] = SKIPPED_FILE.exec(l) ?? [];
      return file === '' ? [] : [{ file, tests: Number(tests) }];
    }),
  };
};

/** The shared probe (packages/config/testing) over the gate's own runner. @param {string} root @returns {Promise<GameProbe>} */
export const gameProbe = async (root) => probeWith(async (cmd, args) => run(cmd, args, root));

/** @param {readonly string[]} names */
const gameSkipLine = (names) => `${gameRunningNote(names)}, budgets not measured`;
const GAME_SKIP = gameRunningNote([]);

/** The skip count on vitest's summary line, "Tests  3 passed | 1 skipped (4)". @param {string} stdout */
const skippedTests = (stdout) => {
  const line = stdout
    .split('\n')
    .map((l) => l.trim())
    .find((l) => l.startsWith('Tests '));
  const part = (line ?? '')
    .slice('Tests '.length)
    .split('|')
    .map((p) => p.trim())
    .find((p) => p.includes(' skipped'));
  return part === undefined ? 0 : Number.parseInt(part, 10);
};

/**
 * @typedef {{ kind: 'did-not-run', why: string } | { kind: 'fail' } | { kind: 'unclean', names: readonly string[] }
 *   | { kind: 'game', names: readonly string[] } | { kind: 'unexplained-skip', skipped: number } | { kind: 'pass' }} BudgetVerdict
 */

/**
 * The budget run's verdict, most severe first (R18): a crash, a timeout or no summary is did-not-run whatever
 * it printed; a failed test is FAIL, or SKIP when a game was seen (D1); a failed re-probe is did-not-run; only then a
 * game (seen by the re-probe, or named by the guard's refusal line on a skipped test) is SKIP.
 * @param {Run} r @param {GameProbe} after the probe taken once the run ended @returns {BudgetVerdict}
 */
const budgetVerdict = (r, after) => {
  const status = classifyExit(r, [1]);
  if (status === DNR) {
    return {
      kind: 'did-not-run',
      why: `exit ${String(r.code)}, ${r.error ?? r.signal ?? 'no exit code'}`,
    };
  }
  if (!r.stdout.split('\n').some((l) => SUMMARY.test(l.trim()))) {
    return { kind: 'did-not-run', why: `exit ${String(r.code)}, no reporter summary line` };
  }
  const skipped = skippedTests(r.stdout);
  // A refusal counts only beside a skipped test: a failed test quoting the line is no refusal.
  const refused = skipped > 0 ? refusedGames(`${r.stdout}\n${r.stderr}`) : [];
  const seen = after.ok ? after.names : [];
  if (status === 'FAIL') {
    // D1: the user's PC use never fails the gate, so a failure with a game seen is SKIP, held.
    const games = [...new Set([...seen, ...refused])];
    return games.length > 0 ? { kind: 'unclean', names: games } : { kind: 'fail' };
  }
  if (!after.ok) {
    return { kind: 'did-not-run', why: `game probe after the run failed: ${after.why}` };
  }
  if (seen.length > 0 || refused.length > 0) {
    return { kind: 'game', names: [...new Set([...seen, ...refused])] };
  }
  return skipped > 0 ? { kind: 'unexplained-skip', skipped } : { kind: 'pass' };
};

/**
 * R16, R17: only when apps/daemon is affected, and only with the game closed:
 * a running game is SKIP with the images named, a failed probe is did-not-run. Probed before and after the run.
 * @param {string} root @param {readonly Workspace[]} affected
 * @param {{ probe: (root: string) => Promise<GameProbe>, runBudget: (root: string) => Promise<Run> }} [io]
 * @returns {Promise<Leg>}
 */
export const budgetLeg = async (
  root,
  affected,
  io = { probe: gameProbe, runBudget: runBudgetTests },
) => {
  if (!affected.some((w) => w.dir === 'apps/daemon')) {
    return withDetail(leg('budget', 'SKIP', 0), ['apps/daemon is not in the affected set']);
  }
  if (!existsSync(join(root, 'apps/daemon/test/budget'))) {
    return withDetail(leg('budget', 'SKIP', 0), [
      'no budget tests under apps/daemon/test/budget yet',
    ]);
  }
  const start = nowMs();
  const game = await io.probe(root);
  if (!game.ok) {
    return didNotRun(
      'budget',
      nowMs() - start,
      `game probe failed: ${game.why}, budgets not measured`,
    );
  }
  /** @param {readonly string[]} names */
  const gameSkip = (names) =>
    withDetail(leg('budget', 'SKIP', nowMs() - start), [gameSkipLine(names)]);
  if (game.names.length > 0) {
    return gameSkip(game.names);
  }
  const r = await io.runBudget(root);
  const verdict = budgetVerdict(r, await io.probe(root));
  const ms = () => nowMs() - start;
  switch (verdict.kind) {
    case 'did-not-run':
      return withDetail(didNotRun('budget', ms(), verdict.why), tailOf(r));
    case 'fail':
      return withDetail(leg('budget', 'FAIL', ms()), tailOf(r));
    case 'unclean':
      return withDetail(leg('budget', 'SKIP', ms()), [
        `budget not measured cleanly: ${gameRunningNote(verdict.names)}`,
      ]);
    case 'game':
      return gameSkip(verdict.names);
    case 'unexplained-skip':
      // A skip without the game line measured nothing: never a PASS.
      return withDetail(
        didNotRun(
          'budget',
          ms(),
          `${String(verdict.skipped)} skipped budget test without a game line, budgets not measured`,
        ),
        tailOf(r),
      );
    case 'pass':
      return leg('budget', 'PASS', ms());
  }
};

/** Strict: an unknown flag or a positional (a file list, TS-TEST-12) throws. @param {readonly string[]} argv */
const parseArgs = (argv) => {
  const { values } = parseCli({
    args: [...argv],
    strict: true,
    allowPositionals: false,
    options: {
      root: { type: 'string' },
      'affected-ceiling-ms': { type: 'string' },
      'full-ceiling-ms': { type: 'string' },
      'calibration-ms': { type: 'string' },
      static: { type: 'boolean' },
      'before-install': { type: 'boolean' },
      again: { type: 'boolean' },
    },
  });
  const others = Object.keys(values).filter((name) => name.endsWith('-ms'));
  if (values.static === true && others.length > 0) {
    throw new Error(`--static takes only --root, not --${others.join(', --')}`);
  }
  /** @param {string | undefined} v */
  const ms = (v) => (v === undefined ? undefined : Number(v));
  return {
    isStatic: values.static === true,
    isAsked: values['before-install'] === true,
    isAgain: values.again === true,
    root: values.root === undefined ? TOOLS_ROOT : resolve(values.root),
    affectedCeilingMs: ms(values['affected-ceiling-ms']),
    fullCeilingMs: ms(values['full-ceiling-ms']),
    calibrationMs: values['calibration-ms'],
  };
};
/** @param {unknown} error @public */
export const messageOf = (error) => (error instanceof Error ? error.message : String(error));

/** @param {unknown} error @param {number} ms @returns {Leg[]} */
const selectionCrashed = (error, ms) => [
  didNotRun('selection', ms, messageOf(error)),
  didNotRun('vitest', 0, 'no selection'),
];

/** @typedef {'gate' | 'static' | 'landing' | 'full' | 'touched' | 'lint' | 'unit' | 'pc-files'} Verdict which run speaks */
const VERDICT = Object.freeze(['PASS', 'FAIL', 'DID NOT RUN']);
/** @param {Verdict} who @param {number} code */
export const verdictLine = (who, code) => `${who}: ${VERDICT[code] ?? 'DID NOT RUN'}`;

/** @param {Verdict} who @param {unknown} error */
export const endedByThrow = (who, error) => {
  report(didNotRun(who, 0, messageOf(error)));
  print(verdictLine(who, 2));
  return 2;
};
/** @param {string} line */
export const print = (line) => {
  process.stdout.write(`${line}\n`);
};

/** @param {Leg} l */
export const report = (l) => {
  print(`${l.status} ${l.leg} ${String(l.ms)}`);
  l.detail.forEach((d) => {
    print(`    ${d}`);
  });
};

/** @param {Selection} sel */
export const describeBase = (sel) => {
  if (sel.base === undefined) {
    return 'gate: full run, no full-green base recorded';
  }
  const trigger = sel.trigger === undefined ? '' : `, full run: run-all trigger ${sel.trigger}`;
  return `gate: base ${sel.base} (last full-green)${trigger}`;
};

/**
 * S32 R5: the extension's build leg runs when the affected set holds apps/browser-ext or packages/contracts.
 * @param {readonly Workspace[]} affected @returns {boolean}
 */
export const extensionBuildWanted = (affected) =>
  affected.some((w) => w.dir === 'apps/browser-ext' || w.dir === 'packages/contracts');

/** S32 R5: WXT's build of the extension; a failed build is FAIL. @param {string} root @param {readonly Workspace[]} affected @returns {Promise<Leg>} */
const extensionBuildLeg = async (root, affected) => {
  if (!extensionBuildWanted(affected)) {
    return withDetail(leg('browser-ext build', 'SKIP', 0), [
      'neither apps/browser-ext nor packages/contracts is in the affected set',
    ]);
  }
  const app = join(root, 'apps', 'browser-ext');
  const start = nowMs();
  return exitLeg(
    'browser-ext build',
    start,
    await node(join(app, 'node_modules/wxt/bin/wxt.mjs'), ['build'], app),
  );
};

/** One ESLint process, with the heap a part of the whole tree needs. @param {readonly string[]} args @param {Where} where */
export const runEslint = async (args, where) =>
  nodeWith([ESLINT_HEAP])(TOOLS.eslint, ['--no-warn-ignored', ...args], where);

/** ESLint answers 0 or 1 when it linted. @param {Run} r */
export const didNotLint = (r) => classifyExit(r, [1]) === DNR;

/** @param {string} root @param {Selection} sel */
const eslintLeg = async (root, sel) =>
  fileLeg('eslint', checkedFiles(sel).lint, async (f) => {
    const parts = sel.full ? lintParts(root, existsSync) : [f];
    const runs = parts.map(async (p) => runEslint(p, root));
    return lintRunOf(await Promise.all(runs), { isLost: didNotLint, tail: TAIL_LINES });
  });

/** @param {string} root @param {Selection} sel */
const prettierLeg = async (root, sel) =>
  fileLeg('prettier', checkedFiles(sel).format, async (f) =>
    node(
      TOOLS.prettier,
      ['--check', '--ignore-unknown', '--no-error-on-unmatched-pattern', ...f],
      root,
    ),
  );

/** The configs whose folder holds the file, the nearest first. @param {readonly string[]} configs @param {string} file */
const configsAbove = (configs, file) =>
  configs
    .filter((config) => file.startsWith(config.slice(0, -'tsconfig.json'.length)))
    .toSorted((x, y) => y.length - x.length);

/**
 * Which tsconfig.json takes each file into its program, by the compilers' own listing: the nearest above it, else any. An exit 0 of
 * another one says nothing of the file.
 * @param {string} root @param {readonly string[]} files on disk
 */
const programsOf = async (root, files) => {
  const all = findTsconfigs(root, '');
  const { vue } = routeTsconfigs(root, all);
  /** @type {Map<string, Promise<ReadonlySet<string>>>} */ const listings = new Map();
  const listed = async (/** @type {string} */ checker, /** @type {string} */ config) => {
    const r = await node(checker, ['--listFilesOnly', '-p', config], root);
    if (r.error !== undefined || r.code !== 0) {
      throw new Error(`${config} lists no files: ${tailOf(r).join(' | ')}`);
    }
    return new Set(lines(r.stdout).map(repoPath(root)));
  };
  const holds = async (/** @type {string} */ file, /** @type {string} */ config) => {
    // Plain tsc lists no .vue file.
    const checker = file.endsWith('.vue') ? vueTscFor(root, config) : TOOLS.tsc;
    const key = `${checker} ${config}`;
    const listing = listings.get(key) ?? listed(checker, config);
    listings.set(key, listing);
    return (await listing).has(file);
  };
  const firstOf = async (/** @type {string} */ file, /** @type {readonly string[]} */ configs) => {
    const held = await Promise.all(configs.map(async (config) => holds(file, config)));
    return configs.find((_, i) => held[i] === true);
  };
  return Promise.all(
    files.map(async (file) => {
      const configs = file.endsWith('.vue') ? vue : all;
      const above = configsAbove(configs, file);
      const config = (await firstOf(file, above)) ?? (await firstOf(file, configs));
      return { file, config };
    }),
  );
};

// A plain script or a planted tree may be in no program: the gate checks no types of theirs either.
const UNTYPED = /\.c?js$/u;

/** The type check over the programs that hold the changed files; one that is in none did not run. @param {string} root @param {Selection} sel @returns {Promise<readonly Leg[]>} */
export const changedTypes = async (root, sel) => {
  const code = sel.touched.filter((f) => CODE.test(f) && !f.startsWith(PLANTED));
  const programs = await programsOf(
    root,
    code.filter((f) => sel.changed.includes(f)),
  );
  const loose = programs.flatMap(({ file, config }) =>
    config === undefined && !UNTYPED.test(file) ? [file] : [],
  );
  // What imported a deleted file is looked for where the file was.
  const gone = code.filter((f) => !sel.changed.includes(f));
  const all = findTsconfigs(root, '');
  const configs = [
    ...new Set([
      ...programs.flatMap(({ config }) => config ?? []),
      ...gone.flatMap((f) => configsAbove(all, f).slice(0, 1)),
      ...sel.changed.filter((f) => all.includes(f)),
    ]),
  ];
  const routed = routeTsconfigs(root, configs);
  const legs = await Promise.all([
    tscLeg(root, sel, { all: configs, configs: routed.tsc, vueOnTsc: routed.vueOnTsc }),
    vueTscLeg(root, routed.vue),
  ]);
  const why = loose.map(
    (f) => `${f} is in no tsconfig.json: nothing checks its types. Fix: add it to an include`,
  );
  return why.length === 0 ? legs : [...legs, withDetail(leg('types', DNR, 0), why)];
};

/** `pnpm t`: ESLint, Prettier and the type check for the changed files alone. @param {string} root @param {Selection} given */
export const changedChecks = async (root, given) => {
  const sel = { ...given, full: false };
  const [types, ...legs] = await Promise.all([
    changedTypes(root, sel),
    eslintLeg(root, sel),
    prettierLeg(root, sel),
    // Over the whole tree: a change breaks these in a file it did not touch.
    knipLeg(root),
    depcruiseLeg(root),
  ]);
  return [...legs, ...types];
};

/** The legs that only read the tree: no test, no build. @param {string} root @param {Selection} sel @param {readonly Workspace[]} affected */
const checkLegs = async (root, sel, affected) => {
  const configs = typecheckConfigs(root, sel, affected);
  const routed = routeTsconfigs(root, configs);
  // ESLint's processes grow to 12 GB of with-timeout.exe's 16 and outlast the rest, so the other large ones take turns: knip with its
  // 6.5 GB while ESLint is small, then tsc, then vue-tsc.
  const after = async (
    /** @type {Promise<Leg>} */ earlier,
    /** @type {() => Promise<Leg>} */ start,
  ) => {
    await earlier;
    return start();
  };
  const knip = knipLeg(root);
  const tsc = after(knip, async () =>
    tscLeg(root, sel, { all: configs, configs: routed.tsc, vueOnTsc: routed.vueOnTsc }),
  );
  return Promise.all([
    tsc,
    after(tsc, async () => vueTscLeg(root, routed.vue)),
    eslintLeg(root, sel),
    prettierLeg(root, sel),
    after(knip, async () => depcruiseLeg(root)),
    knip,
    duplicationLeg(root),
  ]);
};

/** @param {string} root @param {Selection} sel @param {readonly Workspace[]} affected */
const staticLegs = async (root, sel, affected) => {
  const [checks, ...others] = await Promise.all([
    checkLegs(root, sel, affected),
    extensionBuildLeg(root, affected),
    ...STORE_LEGS.map(async (def) => storeLeg(root, def)),
  ]);
  return [...checks, ...others];
};

/** The whole tree, whatever was recorded green: --static neither reads nor writes the record. @type {Selection} */
export const WHOLE_TREE = Object.freeze({
  recordPath: '',
  base: undefined,
  touched: [],
  changed: [],
  trigger: undefined,
  full: true,
});

/** The seven checks over the whole tree (S7 R18). @param {string} root */
export const wholeTreeChecks = async (root) => checkLegs(root, WHOLE_TREE, []);

/** The gate's legs over the whole tree that run no vitest: the checks, the extension's build, the store legs. @param {string} root @public */
export const wholeTreeStatics = async (root) => staticLegs(root, WHOLE_TREE, workspaces(root));

/** The budget leg over the whole tree (S7 R16, R17). @param {string} root @param {Record<string, string | undefined>} env @public */
export const wholeTreeBudget = async (root, env) =>
  budgetLeg(root, workspaces(root), {
    probe: gameProbe,
    runBudget: async (r) => runBudgetTests(r, env),
  });

/** `--static`: the checks alone. A leg that did not run is exit 2, as in the gate. @param {string} root @param {(root: string) => Promise<readonly Leg[]>} [checks] @returns {Promise<number>} */
export const staticRun = async (root, checks = wholeTreeChecks) => {
  const legs = await checks(root);
  legs.forEach(report);
  const code = exitCodeOf(legs);
  print(verdictLine('static', code));
  return code;
};

/**
 * S9 R47: the cargo legs and native-tests, all decided in runCargoLegs (default-deny) over the
 * gate's own `run`, the complete change list, the crate's include targets and layer 2's raw pick.
 * native-tests' vitest gets `env`, the gate's vitest environment.
 * @param {string} root @param {Selection} sel
 * @param {{ chosen: Chosen, env: Record<string, string | undefined>, nativeLeg?: import('./cargo-legs.mjs').NativeLeg }} run1 @returns {Promise<readonly Leg[]>}
 */
export const cargoLegs = async (root, sel, { chosen, env, nativeLeg }) => {
  // vitest --changed diffs from the merge base, the touched list from the base itself: off the
  // ancestry line (or when git cannot tell) the pick misses files, so it is unknown and native-tests run.
  const ancestry =
    sel.base === undefined
      ? undefined
      : await run('git', ['-C', root, 'merge-base', '--is-ancestor', sel.base, 'HEAD'], root);
  const pickKnown =
    chosen.ok && (ancestry === undefined || (ancestry.error === undefined && ancestry.code === 0));
  const cargo = resolveCargo({ env: ENV, exists: existsSync });
  const crate = {
    manifest: existsSync(join(root, 'native', 'Cargo.toml')),
    dir: existsSync(join(root, 'native')),
  };
  return runCargoLegs({
    root,
    cargo,
    run,
    vitestRun: async (cmd, args, cwd) => run(cmd, args, { cwd, env }),
    crate,
    touched: sel.touched,
    full: sel.full,
    includes: nativeIncludes(root),
    ...(nativeLeg === undefined ? {} : { nativeLeg }),
    // An unknown pick (a crashed selection) leaves vitestPicked out: native-tests then run.
    ...(pickKnown ? { vitestPicked: chosen.picked.map((p) => p.f) } : {}),
  });
};

/** A SKIP never counts as PASS or FAIL: the exit follows the other legs. @param {readonly Leg[]} legs */
export const exitCodeOf = (legs) => {
  if (legs.some((l) => l.status === DNR)) {
    return 2;
  }
  return legs.some((l) => l.status === 'FAIL') ? 1 : 0;
};

/** On a green run over a clean tree, HEAD becomes the next selection base. @param {string} root @param {Selection} sel */
const recordGreen = async (root, sel) => {
  if (lines(await git(root, ['status', '--porcelain'])).length > 0) {
    return;
  }
  const head = (await git(root, ['rev-parse', 'HEAD'])).trim();
  writeFileSync(sel.recordPath, `${head}\n`);
  print(`gate: full-green base recorded ${head}`);
};

/**
 * Budgets owed but not measured (the game ran) hold the full-green record: else the next run's base
 * leaves apps/daemon unaffected and the budgets never run. Returns the line why, or undefined.
 * @param {readonly Leg[]} legs @returns {string | undefined}
 */
export const greenRecordHold = (legs) => {
  const skipped = legs.find((l) => l.leg === 'budget' && l.status === 'SKIP')?.detail[0];
  const at = skipped?.indexOf(GAME_SKIP) ?? -1;
  if (skipped === undefined || at < 0) {
    return undefined;
  }
  const names = skipped.slice(at + GAME_SKIP.length).replace(/, budgets not measured$/u, '');
  return `budget SKIP (game running: ${names}), full-green base not recorded`;
};

/**
 * What the run does with the full-green record: a hold beats a green exit, only exit 0 records.
 * @param {readonly Leg[]} legs @returns {'hold' | 'record' | 'none'}
 */
export const finishRun = (legs) => {
  if (greenRecordHold(legs) !== undefined) {
    return 'hold';
  }
  return exitCodeOf(legs) === 0 ? 'record' : 'none';
};

/** Runs the gate. A throw anywhere in it is did-not-run (R18). @param {readonly string[]} argv @returns {Promise<number>} 0 pass, 1 fail, 2 did not run */
export const main = async (argv) => {
  try {
    return await gate(argv);
  } catch (error) {
    return endedByThrow(argv.includes('--static') ? 'static' : 'gate', error);
  }
};

/** What each whole check hands beforeInstall of the process it runs in. */
export const HERE = Object.freeze({
  env: ENV,
  node: process.version,
  now: wallMs,
  git,
  print,
});

/** @param {readonly string[]} argv @returns {Promise<number>} */
const gate = async (argv) => {
  const opts = parseArgs(argv);
  const { root, isAsked, isAgain, isStatic } = opts;
  const who = isStatic ? 'static' : 'gate';
  return beforeInstall(
    { who, command: async () => Promise.resolve(who), root, isAsked, isAgain, ...HERE },
    async () => (isStatic ? { code: await staticRun(root), isWhole: true } : wholeGate(opts)),
  );
};

/** A warning, like the per-file budgets: the leg timeout is the hang guard. @param {'full' | 'affected'} kind @param {number} wall @param {number} ceiling */
export const ceilingLeg = (kind, wall, ceiling) =>
  withDetail(leg('ceiling', wall > ceiling ? 'WARN' : 'PASS', wall), [
    `${kind} run wall time ${String(Math.round(wall))} ms, ceiling ${String(ceiling)} ms`,
  ]);

/** @param {ReturnType<typeof parseArgs>} opts @returns {Promise<import('./landing/before-install.mjs').End>} */
const wholeGate = async (opts) => {
  const gateStart = nowMs();
  // First, on a quiet machine: before the selection and the static legs run in parallel.
  const calibration = calibrate(opts.calibrationMs);
  print(calibration.line);
  const sel = await select(opts.root);
  const { root } = opts;
  print(describeBase(sel));
  const affected = affectedWorkspaces(workspaces(root), sel);
  const names = affected.length === 0 ? 'none' : affected.map((w) => w.dir).join(', ');
  print(`gate: affected workspaces: ${names}`);
  const statics = await staticLegs(root, sel, affected);
  // After the static legs: R19 times each test file, so the suite never shares the machine with them.
  const chosen = await chooseTests(root, sel);
  // S9 R47: after the static legs and before the vitest legs, one cargo command at a time.
  // One factor for every vitest leg (main, native-tests, budget): the tests' loadScaledMs reads it beside the calibration.
  const timeouts = await scaledTimeouts(calibration.ms, root);
  const env = vitestEnv(calibration, timeouts);
  const cargo = await cargoLegs(root, sel, { chosen, env });
  const legs = [...statics, ...cargo, ...(await vitestLegs(root, sel, { chosen, timeouts, env }))];
  const wall = nowMs() - gateStart;
  const scaled = runCeilings(calibration.ms);
  legs.push(
    sel.full
      ? ceilingLeg('full', wall, opts.fullCeilingMs ?? scaled.fullMs)
      : ceilingLeg('affected', wall, opts.affectedCeilingMs ?? scaled.affectedMs),
  );
  // After the timed legs: the budget tests measure the daemon and must not share the machine with them.
  legs.push(
    await budgetLeg(root, affected, {
      probe: gameProbe,
      runBudget: async (r) => runBudgetTests(r, env),
    }),
  );
  legs.forEach(report);
  const code = exitCodeOf(legs);
  const next = finishRun(legs);
  if (next === 'hold') {
    print(`gate: ${String(greenRecordHold(legs))}`);
  } else if (next === 'record') {
    await recordGreen(root, sel);
  }
  print(verdictLine('gate', code));
  return { code, isWhole: next === 'record' };
};

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    process.exitCode = await main(process.argv.slice(2));
  } catch {
    // The last resort: a throw in the did-not-run report itself is still exit 2, never 0 or 1.
    process.exitCode = 2;
  }
}
