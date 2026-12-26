// TS-TEST-23: a test file that starts a process or a worker thread states its wall-time bound through loadScaledMs. The real
// work of a child or a worker stretches under a parallel run's load, which vitest's default timeout (scaled only by a
// single-thread calibration) does not see (11.12.2026: brand-install.test.ts timed out at 5200 ms in a whole run).
export type SourceFile = { readonly path: string; readonly text: string };

/** A repo helper that starts a process or a worker, by its exported name and the file that defines it. */
export type ProcessHelper = { readonly name: string; readonly file: string };

/**
 * The repo's helpers a test calls to start a child process or a worker thread. A helper not listed here is seen only
 * when its test calls a node API or spawnTracked itself; a listed one whose file starts nothing any more fails the check.
 */
export const PROCESS_HELPERS = [
  { name: 'spawnTracked', file: 'packages/config/testing/children.ts' },
  { name: 'createNodeWorkerPort', file: 'packages/store/src/read-worker/node-worker.ts' },
  { name: 'runScript', file: 'apps/overlay/build/fake-vendor.ts' },
  { name: 'runGit', file: 'apps/overlay/build/fake-vendor.ts' },
  { name: 'buildOverlay', file: 'apps/overlay/test/e2e/overlay-app.ts' },
  { name: 'launchOverlay', file: 'apps/overlay/test/e2e/overlay-app.ts' },
  { name: 'startSecond', file: 'apps/overlay/test/e2e/overlay-app.ts' },
  { name: 'launchLogin', file: 'apps/overlay/test/e2e/login-app.ts' },
  { name: 'startFakeGame', file: 'apps/overlay/sim/fake-game-client.ts' },
  { name: 'openHubBrowser', file: 'apps/daemon/test/hub-browser.ts' },
  { name: 'spawnMainDaemon', file: 'apps/daemon/test/spawned-daemon.ts' },
  { name: 'spawnBundleDaemon', file: 'apps/daemon/test/spawned-daemon.ts' },
  { name: 'startTempDaemon', file: 'apps/browser-ext/test/harness/daemon.ts' },
  { name: 'withTempDaemon', file: 'apps/browser-ext/test/harness/daemon.ts' },
  { name: 'applyPatches', file: 'apps/overlay/test/harness/patched-tree.ts' },
  { name: 'applyOnto', file: 'apps/overlay/test/harness/patched-tree.ts' },
  { name: 'profilePids', file: 'packages/config/testing/browser-profiles.ts' },
  { name: 'killByProfile', file: 'packages/config/testing/browser-profiles.ts' },
  { name: 'sweepStaleProfiles', file: 'packages/config/testing/browser-profiles.ts' },
  { name: 'holderPids', file: 'apps/overlay/test/e2e/home-cleanup.ts' },
  { name: 'releaseHome', file: 'apps/overlay/test/e2e/home-cleanup.ts' },
  { name: 'cleanHome', file: 'apps/overlay/test/e2e/home-cleanup.ts' },
  { name: 'skipWhileGameRuns', file: 'apps/daemon/test/budget/game-closed.ts' },
] as const satisfies readonly ProcessHelper[];

/** A test file that starts a process with no bound of its own, and why vitest's default is ample for it. */
export type ProcessExempt = { readonly file: string; readonly reason: string };

const AMPLE = (alone: number, capped: number): string =>
  `slowest test ${String(alone)} ms alone, ${String(capped)} ms held to 0.3 of a core (11.12.2026): far inside vitest's 5 s default, which the gate scales`;

/** Files whose process starts are short enough for the default timeout, each by its measured need. */
export const PROCESS_EXEMPT = [
  { file: 'apps/daemon/src/start/flags.test.ts', reason: AMPLE(41, 462) },
  { file: 'apps/daemon/src/start/token.test.ts', reason: AMPLE(49, 429) },
  { file: 'packages/store/src/open.test.ts', reason: AMPLE(1324, 1317) },
  { file: 'scripts/fetch-node.test.ts', reason: AMPLE(56, 504) },
] as const satisfies readonly ProcessExempt[];

/**
 * node's own process and thread starts; a member call (`port.spawn()`, `re.exec()`) is no start of its own. `exec` alone
 * is left out: a local function of that name is common (writer.test.ts), and node's own runs a shell.
 */
const NODE_START =
  /(?<![\w.$])(?:spawn|spawnSync|fork|execSync|execFile|execFileSync)\s*\(|(?<![\w.$])new\s+Worker\s*\(/u;
const SPAWN_TRACKED = /(?<![\w.$])spawnTracked\s*\(/u;
const BOUND = /(?<![\w.$])loadScaledMs\s*\(/u;
/** A line that is only a comment: naming spawn( or loadScaledMs( there counts for nothing. */
const COMMENT_LINE = /^\s*(?:\/\/|\/\*|\*)/u;
const QUOTES = ["'", '"', '`'] as const;
const isQuote = (c: string): boolean => QUOTES.some((quote) => quote === c);

/**
 * The text with every string literal's content dropped, so planted code (`'spawn(x)'`, a template of a test file) is
 * neither a start nor a bound. A quote or apostrophe string ends at its line's end, so a stray quote in a regex literal
 * hides one line at most.
 */
const withoutStrings = (text: string): string => {
  let out = '';
  let quote = '';
  for (let i = 0; i < text.length; i += 1) {
    const c = text.charAt(i);
    if (quote === '') {
      quote = isQuote(c) ? c : '';
      out += c;
    } else if (c === '\\') {
      i += 1;
    } else if (c === quote || (c === '\n' && quote !== '`')) {
      quote = '';
      out += c;
    }
  }
  return out;
};

const code = (text: string): string =>
  withoutStrings(
    text
      .split('\n')
      .filter((line) => !COMMENT_LINE.test(line))
      .join('\n'),
  );

const callOf = (names: readonly string[]): RegExp =>
  new RegExp(String.raw`(?<![\w.$])(?:${names.join('|')})\s*\(`, 'u');

/**
 * TS-TEST-23: each test file of `files` that starts a process or a worker (a node API, or a call of a `helpers` name)
 * and states no loadScaledMs bound, `exempt` aside; then each helper whose file no longer starts a process itself or
 * through spawnTracked, and each exemption whose file starts none any more.
 */
export const unboundedProcessTests = (
  files: readonly SourceFile[],
  helpers: readonly ProcessHelper[],
  exempt: readonly ProcessExempt[],
): readonly string[] => {
  const helperCall = callOf(helpers.map((helper) => helper.name));
  const byPath = new Map(files.map((file) => [file.path, code(file.text)]));
  const starts = (path: string): boolean => {
    const body = byPath.get(path) ?? '';
    return NODE_START.test(body) || helperCall.test(body);
  };
  const isExempt = (path: string): boolean => exempt.some((entry) => entry.file === path);
  const unbounded = files
    .filter((file) => file.path.endsWith('.test.ts') && !isExempt(file.path))
    .filter((file) => starts(file.path) && !BOUND.test(byPath.get(file.path) ?? ''))
    .map(
      (file) =>
        `TS-TEST-23: ${file.path} starts a process or a worker and states no loadScaledMs bound anywhere in the file (the check proves at least one stated bound per file). Fix: give each test (or hook) that starts one a timeout of loadScaledMs(<about 3x its need under load>) from @exile-workbench/config/testing`,
    );
  const startsNothing = helpers
    .filter((helper) => {
      const body = byPath.get(helper.file);
      // A helper may start its process through another listed helper (applyOnto runs git through runGit).
      return (
        body === undefined ||
        !(NODE_START.test(body) || SPAWN_TRACKED.test(body) || helperCall.test(body))
      );
    })
    .map(
      (helper) =>
        `TS-TEST-23: PROCESS_HELPERS lists ${helper.name} in ${helper.file}, which starts no process there. Fix: correct the file or delete the entry`,
    );
  const staleExempt = exempt
    .filter((entry) => !starts(entry.file))
    .map(
      (entry) =>
        `TS-TEST-23: PROCESS_EXEMPT lists ${entry.file}, which starts no process any more. Fix: delete the entry`,
    );
  return [...unbounded, ...startsNothing, ...staleExempt];
};
