// The gate's cargo legs and the backup exe's freshness stamp (S9 R46, R47, E26, E27): exports resolveCargo, the selection predicates, the leg tables, ensureBackupExe, nativeBuild and runCargoLegs.
// The gate (Task 24) hands its own `run`; ensureBackupExe falls back to the real process, git and disk below when a caller hands none.
// eslint-disable-next-line no-restricted-imports -- R46: the default build runs git and cargo when no `run` is handed
import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
// eslint-disable-next-line no-restricted-imports -- R46: the default stamp read and write and the exe check
import {
  existsSync,
  globSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  realpathSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { join, posix, win32 } from 'node:path';
import { performance } from 'node:perf_hooks';
import process from 'node:process';
import { fileURLToPath, URL } from 'node:url';

/** @typedef {{ code: number | null, signal: string | null, error: string | undefined, stdout: string, stderr: string }} Run */
/** @typedef {'PASS' | 'WARN' | 'FAIL' | 'SKIP' | 'DID-NOT-RUN'} Status */
/** @typedef {{ leg: string, status: Status, ms: number, detail: string[] }} Leg */
/** @typedef {(cmd: string, args: readonly string[], cwd: string) => Promise<Run>} RunFn */
/** @typedef {{ readonly ok: true, readonly path: string } | { readonly ok: false, readonly why: string }} Cargo */
/** @typedef {{ readonly ok: true, readonly paths: readonly string[] } | { readonly ok: false, readonly why: string }} Includes */
/**
 * `includes`: the repo files the crate compiles in (missing = unknown). `vitestPicked`: `vitest --changed`'s
 * pick before the native tests leave it (missing = unknown). Unknown always runs the legs.
 * @typedef {{ readonly touched: readonly string[], readonly full: boolean, readonly includes?: Includes, readonly vitestPicked?: readonly string[] }} Selection
 */
/** @typedef {{ readonly manifest: boolean, readonly dir: boolean }} Crate */
/** @typedef {{ readonly path: string, readonly text: string }} Source */
/** @typedef {{ readonly leg: string, readonly args: readonly string[] }} CargoLeg */
/** The last leg of a run in place of `native-tests`. @typedef {{ readonly leg: string, readonly start: () => Promise<Run> }} NativeLeg */
/** @typedef {{ readonly path: string, readonly bytes: Uint8Array }} TrackedFile */
/** @typedef {{ readonly exists: (path: string) => boolean, readonly read: (path: string) => string | undefined, readonly write: (path: string, text: string) => void }} Disk */
/**
 * @typedef {{ readonly root?: string, readonly build?: boolean, readonly cargo?: Cargo, readonly run?: RunFn,
 *   readonly hashFiles?: (root: string) => Promise<readonly TrackedFile[]>, readonly disk?: Disk }} EnsureOptions
 */
/** @typedef {{ readonly status: 'FRESH' | 'STALE' | 'BUILT' | 'FAIL' | 'DID-NOT-RUN', readonly exe: string, readonly detail: readonly string[] }} ExeState */

const DNR = 'DID-NOT-RUN';
const TAIL_LINES = 60;
const BUILD_TIMEOUT_MS = 1_800_000;
const STAMP_LENGTH = 64;
/** What the release programs were built of (R46), from a tree's root. @public */
export const BUILD_STAMP = 'native/target/release/ew-backup.src-sha256';
const ROOT = fileURLToPath(new URL('../', import.meta.url));
const VITEST = join(ROOT, 'node_modules', 'vitest', 'vitest.mjs');
const CARGO_PREFIXES = Object.freeze([
  'native/',
  'packages/contracts/fixtures/backup/',
  'packages/contracts/fixtures/vision/',
  'packages/contracts/fixtures/pob/',
]);
const CARGO_FILES = Object.freeze(['scripts/cargo-legs.mjs']);
const SNAPSHOT_PREFIX = 'packages/store/src/snapshot/';

/** The programs of the cargo workspace (S9 R46, S39 D-S39-3, S40 D-S40-7): one build makes all, one stamp covers all. @type {readonly string[]} */
export const NATIVE_EXES = Object.freeze(['ew-backup.exe', 'ew-vision.exe', 'ew-pob.exe']);

/** R47's four cargo legs, run in this order one at a time, each in `<root>\native`. @type {readonly CargoLeg[]} */
export const CARGO_LEGS = Object.freeze([
  Object.freeze({ leg: 'cargo-fmt', args: Object.freeze(['fmt', '--check']) }),
  Object.freeze({
    leg: 'cargo-clippy',
    args: Object.freeze(['clippy', '--all-targets', '--locked', '--', '-D', 'warnings']),
  }),
  Object.freeze({ leg: 'cargo-test', args: Object.freeze(['test', '--locked']) }),
  Object.freeze({
    leg: 'cargo-deny',
    args: Object.freeze(['deny', '--offline', '--locked', 'check', 'licenses', 'bans', 'sources']),
  }),
]);

/** R46's native tests: the leg `native-tests` runs them as their own vitest run, the main vitest leg leaves them out. @type {readonly string[]} */
export const NATIVE_TESTS = Object.freeze([
  'apps/daemon/test/backup-exe.e2e.test.ts',
  'apps/daemon/test/backup-parity.e2e.test.ts',
  'apps/daemon/test/backup-job.e2e.test.ts',
  'apps/daemon/test/vision-pictures.e2e.test.ts',
]);

/**
 * R47: a JSON fixture read at run time is invisible to `vitest --changed`, so a touched file under a
 * fixture folder selects its readers through this map (S10 adds its rows in its wire-up).
 * @type {Readonly<Record<string, readonly string[]>>}
 */
export const FIXTURE_READERS = Object.freeze({
  'packages/contracts/fixtures/backup/': Object.freeze([
    'packages/contracts/src/backup/program-output.test.ts',
    'packages/store/src/sqlite-version.test.ts',
    'packages/workers/src/child-lines.test.ts',
    'apps/daemon/src/modules/backup/target.test.ts',
  ]),
  'packages/contracts/fixtures/vision/': Object.freeze([
    'packages/contracts/src/vision/program-output.test.ts',
  ]),
  'packages/contracts/fixtures/pob/': Object.freeze(['packages/contracts/src/pob/pob.test.ts']),
});

// S10 R24: the backup module, the jobs module and store, and the workers' child, spawn and registry files run in the backup job e2e, which `vitest --changed` cannot pick when it is left out.
const BACKUP_JOB_PREFIXES = Object.freeze([
  'apps/daemon/src/modules/backup/',
  // S39 AC11: the fixture pictures' decisions come from the rule and the module's reading of the output.
  'apps/daemon/src/vision-output.ts',
  'packages/vision/src/',
  'packages/workers/src/child',
  'packages/workers/src/node-spawn.ts',
  'packages/workers/src/registry.ts',
  'apps/daemon/src/modules/jobs/',
  'packages/store/src/jobs/',
]);

/** @param {string} path */
const normalise = (path) => path.replaceAll('\\', '/').replace(/^\.\//u, '');

/** @param {readonly string[]} touched @param {(path: string) => boolean} hit */
const anyTouched = (touched, hit) => touched.some((t) => hit(normalise(t)));

/** @param {string} path */
const cargoPath = (path) =>
  CARGO_FILES.includes(path) || CARGO_PREFIXES.some((p) => path.startsWith(p));

/**
 * R46: `CARGO` from the environment, else `<USERPROFILE>\.cargo\bin\cargo.exe` when it exists, else a
 * `why` naming both places.
 * @param {{ env: Readonly<Record<string, string | undefined>>, exists: (path: string) => boolean }} deps @returns {Cargo}
 */
export const resolveCargo = ({ env, exists }) => {
  const fromEnv = env['CARGO'];
  if (fromEnv !== undefined && fromEnv !== '') {
    return { ok: true, path: fromEnv };
  }
  const home = env['USERPROFILE'];
  const fallback =
    home === undefined || home === ''
      ? '%USERPROFILE%\\.cargo\\bin\\cargo.exe'
      : win32.join(home, '.cargo', 'bin', 'cargo.exe');
  if (home !== undefined && home !== '' && exists(fallback)) {
    return { ok: true, path: fallback };
  }
  return { ok: false, why: `cargo not found: CARGO is not set and ${fallback} does not exist` };
};

/** This machine's cargo (R46). @returns {Cargo} */
export const machineCargo = () =>
  // eslint-disable-next-line no-restricted-properties -- R46: CARGO and USERPROFILE name the cargo to run
  resolveCargo({ env: process.env, exists: existsSync });

// rustc takes any delimiter and spacing around `!`: `include_str! ["x"]` names the same file.
const INCLUDE_CALL = /\binclude(?:_str|_bytes)?\s*!\s*[([{]/gu;
const INCLUDE_LITERAL = /\binclude(?:_str|_bytes)?\s*!\s*[([{]\s*"([^"\\]+)"\s*[)\]}]/gu;
// A `#[path = "..."]` module can sit anywhere: its target is never resolved here, so it is unknown.
const PATH_ATTRIBUTE = /#\s*(?:!\s*)?\[\s*path\b/u;

/**
 * R47: the files the crate compiles in through `include!`, `include_str!` or `include_bytes!`, each plain
 * string literal resolved against its .rs file. Any other argument (a raw string, `concat!`) or a target
 * that is absolute or outside the repo makes the list unknown, so the legs run.
 * @param {readonly Source[]} sources repo-relative .rs paths and their text @returns {Includes}
 */
export const includeTargets = (sources) => {
  /** @type {Set<string>} */ const paths = new Set();
  for (const { path, text } of sources) {
    if (PATH_ATTRIBUTE.test(text)) {
      return { ok: false, why: `${path}: a #[path] module attribute` };
    }
    const literals = [...text.matchAll(INCLUDE_LITERAL)].map((m) => m[1] ?? '');
    if (literals.length !== [...text.matchAll(INCLUDE_CALL)].length) {
      return { ok: false, why: `${path}: an include macro whose path is not one string literal` };
    }
    for (const literal of literals) {
      const rel = literal.replaceAll('\\', '/');
      const target = posix.normalize(posix.join(posix.dirname(normalise(path)), rel));
      if (win32.isAbsolute(literal) || target.startsWith('../')) {
        return { ok: false, why: `${path}: include target ${literal} is outside the repo` };
      }
      paths.add(target);
    }
  }
  return { ok: true, paths: [...paths] };
};

/** The .rs files under `<root>/native`, `target/` left out. No `native/` folder holds none. @param {string} root @returns {Source[]} */
const realSources = (root) => {
  const dir = join(root, 'native');
  if (!existsSync(dir)) {
    return [];
  }
  return readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .map((rel) => `native/${normalise(rel)}`)
    .filter((p) => p.endsWith('.rs') && !p.startsWith('native/target/'))
    .map((path) => ({ path, text: readFileSync(join(root, path), 'utf8') }));
};

/**
 * R47: includeTargets over the tree's crate. An unreadable crate is an unknown list, never an empty one.
 * @param {string} root @param {(root: string) => readonly Source[]} [read] @returns {Includes}
 */
export const nativeIncludes = (root, read = realSources) => {
  try {
    return includeTargets(read(root));
  } catch (error) {
    // eslint-disable-next-line no-restricted-syntax -- R47: the refusal is the Result's ok:false, which runs the legs, never an empty list
    return { ok: false, why: `native/ sources unreadable: ${messageOf(error)}` };
  }
};

/**
 * R47: a full run, an unknown include list, or a touched path under `native/` or the backup, vision and pob fixtures,
 * `scripts/cargo-legs.mjs`, or a file the crate includes.
 * @param {Selection} s @returns {boolean}
 */
export const cargoLegsNeeded = ({ touched, full, includes }) => {
  if (full || includes?.ok !== true) {
    return true;
  }
  const { paths } = includes;
  return anyTouched(touched, (p) => cargoPath(p) || paths.includes(p));
};

/**
 * R47: the cargo legs' selection, an unknown or a native-test pick of `vitest --changed` (a change to a
 * file a native test imports), a touched native test, or a touched path under `packages/store/src/snapshot/`,
 * the backup module or the workers' child files (S10 R24).
 * @param {Selection} s @returns {boolean}
 */
export const nativeTestsNeeded = (s) =>
  cargoLegsNeeded(s) ||
  s.vitestPicked === undefined ||
  s.vitestPicked.some((f) => NATIVE_TESTS.includes(normalise(f))) ||
  anyTouched(
    s.touched,
    (p) =>
      p.startsWith(SNAPSHOT_PREFIX) ||
      BACKUP_JOB_PREFIXES.some((prefix) => p.startsWith(prefix)) ||
      NATIVE_TESTS.includes(p),
  );

/** @param {unknown} error */
const messageOf = (error) => (error instanceof Error ? error.message : String(error));

/** @param {Run} r */
const tailOf = (r) =>
  [r.stdout, r.stderr, r.error ?? ''].join('\n').trimEnd().split('\n').slice(-TAIL_LINES);

// eslint-disable-next-line no-restricted-properties -- R47: a leg's wall time is what the gate reports beside its status
const nowMs = () => performance.now();

// Cargo's own line for a subcommand it cannot start (`cargo deny` not installed): the leg never ran.
const NOT_STARTED = /^error: no such command: /mu;

/**
 * One leg through the injected `run`: exit 0 PASS, any other exit FAIL with the tail, a spawn error, a
 * negative (errno) exit, a missing cargo subcommand, a signal, no exit or a throw DID-NOT-RUN. Never PASS
 * without an exit 0.
 * @param {string} name @param {() => Promise<Run>} start1 @returns {Promise<Leg>}
 */
const runLeg = async (name, start1) => {
  const start = nowMs();
  /** @type {Run} */ let r;
  try {
    r = await start1();
  } catch (error) {
    // eslint-disable-next-line no-restricted-syntax -- R47: a run that throws is DID-NOT-RUN, which fails the gate with exit 2, never a silent value
    return { leg: name, status: DNR, ms: 0, detail: [`run threw: ${messageOf(error)}`] };
  }
  const ms = Math.round(nowMs() - start);
  if (
    r.error !== undefined ||
    r.signal !== null ||
    typeof r.code !== 'number' ||
    r.code < 0 ||
    (r.code !== 0 && NOT_STARTED.test(`${r.stdout}\n${r.stderr}`))
  ) {
    return { leg: name, status: DNR, ms, detail: [`exit ${String(r.code)}`, ...tailOf(r)] };
  }
  return r.code === 0
    ? { leg: name, status: 'PASS', ms, detail: [] }
    : { leg: name, status: 'FAIL', ms, detail: tailOf(r) };
};

/** @param {string} name @param {string} why @returns {Leg} */
const skipped = (name, why) => ({ leg: name, status: 'SKIP', ms: 0, detail: [why] });
/** @param {string} name @param {string} why @returns {Leg} */
const didNotRun = (name, why) => ({ leg: name, status: DNR, ms: 0, detail: [why] });

const CARGO_SKIP =
  'no touched file under native/, packages/contracts/fixtures/backup/, vision/ or pob/, a file the crate includes or scripts/cargo-legs.mjs';
const NATIVE_SKIP = `no touched cargo input, native test or file under ${SNAPSHOT_PREFIX}, and vitest --changed picked no native test`;

/**
 * Default-deny: a leg is SKIP only when it is not needed. A needed leg over a tree with no
 * `native/Cargo.toml` is FAIL, except a full run over a tree with no `native/` at all that no change
 * points at; a needed leg with cargo unresolved is DID-NOT-RUN. `undefined` = start the leg.
 * @param {{ name: string, needed: boolean, byChange: boolean, skip: string, crate: Crate, cargo: Cargo }} c @returns {Leg | undefined}
 */
const verdictBeforeRun = ({ name, needed, byChange, skip, crate, cargo }) => {
  if (!needed) {
    return skipped(name, skip);
  }
  if (!crate.manifest) {
    return !byChange && !crate.dir
      ? skipped(name, 'no native/ in this tree and no change points at it')
      : {
          leg: name,
          status: 'FAIL',
          ms: 0,
          detail: ['native/Cargo.toml is missing and the leg is needed'],
        };
  }
  return cargo.ok ? undefined : didNotRun(name, cargo.why);
};

/**
 * R47: the four cargo legs one after another (never in parallel, the machine hard-hangs under parallel
 * compiles), then `native-tests`. A touched list that is not an array is DID-NOT-RUN; a FAIL stops nothing.
 * `vitestRun` starts the native-tests vitest run (the gate's vitest environment), `run` when absent. `nativeLeg` stands in for it.
 * @param {Selection & { root: string, cargo: Cargo, run: RunFn, vitestRun?: RunFn, nativeLeg?: NativeLeg, crate: Crate }} options @returns {Promise<readonly Leg[]>}
 */
export const runCargoLegs = async (options) => {
  const { root, cargo, run, crate } = options;
  const vitestRun = options.vitestRun ?? run;
  const last = options.nativeLeg ?? {
    leg: 'native-tests',
    start: async () => vitestRun(process.execPath, [VITEST, 'run', ...NATIVE_TESTS], root),
  };
  const names = [...CARGO_LEGS.map((l) => l.leg), last.leg];
  if (!Array.isArray(options.touched)) {
    return names.map((name) => didNotRun(name, 'no touched file list'));
  }
  // What the change list alone points at: an unknown pick runs native-tests but is no change.
  const byChange = { ...options, full: false, vitestPicked: options.vitestPicked ?? [] };
  /** @type {Leg[]} */ const legs = [];
  const cargoNeeded = cargoLegsNeeded(options);
  const cargoByChange = cargoLegsNeeded(byChange);
  for (const def of CARGO_LEGS) {
    const early = verdictBeforeRun({
      name: def.leg,
      needed: cargoNeeded,
      byChange: cargoByChange,
      skip: CARGO_SKIP,
      crate,
      cargo,
    });
    // One at a time: each leg awaits the one before it.
    legs.push(
      early ??
        (await runLeg(def.leg, async () =>
          run(cargo.ok ? cargo.path : '', def.args, join(root, 'native')),
        )),
    );
  }
  const early = verdictBeforeRun({
    name: last.leg,
    needed: nativeTestsNeeded(options),
    byChange: nativeTestsNeeded(byChange),
    skip: NATIVE_SKIP,
    crate,
    cargo,
  });
  legs.push(early ?? (await runLeg(last.leg, last.start)));
  return legs;
};

/** Code-unit order, never locale order. @param {TrackedFile} a @param {TrackedFile} b */
const byPath = (a, b) => {
  if (a.path < b.path) {
    return -1;
  }
  return a.path > b.path ? 1 : 0;
};

/**
 * R46: sha256 over the tracked files' paths and bytes, sorted by path. Each file adds its path, a NUL,
 * its byte length and a NUL before its bytes, so no two trees share a stream.
 * @param {readonly TrackedFile[]} files
 */
const stampOf = (files) => {
  const hash = createHash('sha256');
  const sorted = files.toSorted(byPath);
  for (const f of sorted) {
    hash.update(`${normalise(f.path)}\0${String(f.bytes.length)}\0`);
    hash.update(f.bytes);
  }
  return hash.digest('hex');
};

/** @param {string} cmd @param {readonly string[]} args @param {string} cwd @returns {Promise<Run>} */
const realRun = async (cmd, args, cwd) =>
  new Promise((done) => {
    const child = spawn(cmd, args, {
      cwd,
      windowsHide: true,
      timeout: BUILD_TIMEOUT_MS,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    /** @type {string[]} */ const out = [];
    /** @type {string | undefined} */ let error;
    child.stdout.on('data', (/** @type {Buffer} */ c) => out.push(c.toString('utf8')));
    child.stderr.on('data', (/** @type {Buffer} */ c) => out.push(c.toString('utf8')));
    child.once('error', (e) => {
      error = `spawn failed: ${e.message}`;
    });
    child.once('close', (code, signal) => {
      done({ code, signal, error, stdout: out.join(''), stderr: '' });
    });
  });

/**
 * `git ls-files native`: an untracked file under `native/` is not in it, so it never moves the stamp
 * (the gate checks committed trees). `target/` is ignored, so never tracked.
 * @param {string} root @returns {Promise<readonly TrackedFile[]>}
 */
const realHashFiles = async (root) =>
  new Promise((done, fail) => {
    execFile(
      // eslint-disable-next-line sonarjs/no-os-command-from-path -- R46: the developer's git lists the tracked files
      'git',
      ['ls-files', '-z', 'native'],
      { cwd: root, windowsHide: true, timeout: 60_000 },
      (e, stdout) => {
        if (e !== null) {
          fail(new Error('git ls-files native failed', { cause: e }));
          return;
        }
        const paths = stdout.split('\0').filter((p) => p !== '' && !p.startsWith('native/target/'));
        done(paths.map((path) => ({ path, bytes: readFileSync(join(root, path)) })));
      },
    );
  });

/** `create` writes a file that is not there yet, false when it is; `remove` a file that may be gone; `glob` names files under `root`, forward slashes, installed and built ones left out; `spelled` is a path in the disk's own case. @type {Disk & { readonly spelled: (path: string) => string, readonly create: (path: string, text: string) => boolean, readonly remove: (path: string) => void, readonly makeDir: (path: string) => void, readonly glob: (root: string, globs: readonly string[]) => readonly string[] }} */
export const REAL_DISK = Object.freeze({
  exists: existsSync,
  spelled: (path) => realpathSync.native(path),
  glob: (root, globs) =>
    globSync(globs, { cwd: root, exclude: ['**/node_modules/**', '**/dist/**'] }).map((file) =>
      file.replaceAll('\\', '/'),
    ),
  read: (path) => {
    try {
      return readFileSync(path, 'utf8');
    } catch {
      return undefined;
    }
  },
  write: (path, text) => {
    writeFileSync(path, text);
  },
  create: (path, text) => {
    let isMade = true;
    try {
      writeFileSync(path, text, { flag: 'wx' });
    } catch (error) {
      if (!(error instanceof Error && 'code' in error && error.code === 'EEXIST')) {
        throw error;
      }
      isMade = false;
    }
    return isMade;
  },
  remove: (path) => {
    rmSync(path, { force: true });
  },
  makeDir: (path) => {
    mkdirSync(path, { recursive: true });
  },
});

/**
 * S38 R6: rustc writes each crate's source path into the exe's panic messages, and cargo keeps the crates under the user's
 * profile, so an unmapped build carries the Windows user name. trim-paths would do it, cargo 1.99 has it unstable.
 */
const HOME_FLAG = JSON.stringify(`--remap-path-prefix=${homedir()}=~`);
const REMAP_HOME = `build.rustflags=[${HOME_FLAG}]`;

/**
 * R46: the exe is fresh when `native/target/release/ew-backup.src-sha256` holds the hash of the tracked
 * `native/` files and every NATIVE_EXES file sits beside it. Fresh answers at once; stale without `build`
 * answers stale and starts nothing; stale with `build` runs `cargo build --release --locked -j 4` (REMAP_HOME) in `native/`
 * and writes the stamp only after exit 0. An unreadable stamp or one of another length is stale.
 * @param {EnsureOptions} options @returns {Promise<ExeState>}
 */
export const ensureBackupExe = async (options) => {
  const root = options.root ?? ROOT;
  const disk = options.disk ?? REAL_DISK;
  const release = join(root, 'native', 'target', 'release');
  const exe = join(release, 'ew-backup.exe');
  const stampFile = join(root, BUILD_STAMP);
  const stamp = stampOf(await (options.hashFiles ?? realHashFiles)(root));
  const held = disk.read(stampFile)?.trim();
  const missing = () => NATIVE_EXES.filter((name) => !disk.exists(join(release, name)));
  if (held?.length === STAMP_LENGTH && held === stamp && missing().length === 0) {
    return { status: 'FRESH', exe, detail: [] };
  }
  if (options.build !== true) {
    return {
      status: 'STALE',
      exe,
      detail: ['the exe stamp does not match the tracked native/ files'],
    };
  }
  const cargo = options.cargo ?? machineCargo();
  if (!cargo.ok) {
    return { status: DNR, exe, detail: [cargo.why] };
  }
  const leg = await runLeg('cargo-build', async () =>
    (options.run ?? realRun)(
      cargo.path,
      // -j 4 for every caller: the machine hard-hangs under parallel compiles.
      ['build', '--release', '--locked', '--config', REMAP_HOME, '-j', '4'],
      join(root, 'native'),
    ),
  );
  if (leg.status !== 'PASS') {
    return { status: leg.status === 'FAIL' ? 'FAIL' : DNR, exe, detail: leg.detail };
  }
  const unbuilt = missing();
  if (unbuilt.length > 0) {
    const detail = [`cargo build exited 0 but left no ${unbuilt.join(', ')} in ${release}`];
    return { status: 'FAIL', exe, detail };
  }
  disk.write(stampFile, stamp);
  return { status: 'BUILT', exe, detail: [] };
};

/** An exe a test may start is an exit 0. A state with no exit code reads as did not run. @type {Readonly<Partial<Record<ExeState['status'], number>>>} */
const BUILD_EXITS = Object.freeze({ FRESH: 0, BUILT: 0, FAIL: 1 });

/**
 * R47, the daily full run: R46's release build alone, after the cargo legs. The native tests then find their programs fresh in the main
 * vitest run and start no cargo beside it.
 * @param {string} root @param {(options: EnsureOptions) => Promise<ExeState>} [ensure] @returns {NativeLeg}
 */
export const nativeBuild = (root, ensure = ensureBackupExe) => ({
  leg: 'native-build',
  start: async () => {
    const { status, detail } = await ensure({ root, build: true });
    const code = BUILD_EXITS[status] ?? null;
    return { code, signal: null, error: undefined, stdout: detail.join('\n'), stderr: '' };
  },
});
