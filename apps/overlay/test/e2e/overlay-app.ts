// The hidden overlay app for the scenario e2e (headless): builds the unpackaged overlay once per vitest run,
// starts APT main + EE2 renderer in Electron behind wrapper-main.ts on the fake daemon, and hands back the page's CDP
// session, the wrapper's audit, hidden captures and the main log. A start names its game (--game=, poe2 unless a test asks
// poe1, S24 R21). Exports buildOverlay, launchOverlay, e2ePaths.
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isRunning, PROGRAM_MS, spawnTracked } from '@exile-workbench/config/testing';
import { vi } from 'vitest';
import { createClock } from '../../src/adapters/clock.ts';
import type { FakeDaemon } from '../fake-daemon.ts';
import { takeLock } from './build-lock.ts';
import {
  connectCdp,
  FONTS_READY,
  KEEP_SOCKETS,
  overlayPageSocket,
  PAGE_READY,
  PAGE_STATE,
  parsed,
  type Cdp,
} from './cdp-client.ts';
import { electronBinary, loggingFailures } from './e2e-support.ts';
import { cleanHome, endElectron, HOME_PREFIX, sweepHomes } from './home-cleanup.ts';
import {
  assertHostClipboardUntouched,
  AUDIT_MARK,
  AuditSchema,
  CAPTURE_MARK,
  SHOT_NAME,
  ShotStatsSchema,
  WINDOW_MARK,
  wrapperMain,
  type Audit,
} from './wrapper-main.ts';
import { devtoolsFlag } from '../devtools-flag.ts';

export const START_MS = PROGRAM_MS.overlayStart;
/** The longest build-overlay.mjs may take, the e2e files' beforeAll timeout. */
export const BUILD_MS = 600_000;
/**
 * Chromium runs a hidden page's timers once a second. The player's overlay is on the screen, so the hidden one of a test
 * keeps the timers of a shown page.
 */
const SHOWN_PAGE_TIMERS = [
  '--disable-background-timer-throttling',
  '--disable-renderer-backgrounding',
  '--disable-backgrounding-occluded-windows',
] as const;
const DEVTOOLS = /DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)\//u;
const CONNECT = { timeout: 15_000, interval: 1000 } as const;
/** Above home-cleanup.ts's release (20 s) and removal retries (10 s): the afterEach timeout of a file that stops an overlay. */
export const CLEANUP_MS = PROGRAM_MS.cleanup;
const MAIN_LOG = /^main-.*\.log$/u;
/** The user-data folder each profile's start takes (mount.ts USER_DATA_FOLDER, game-choice/start-choice.ts). */
const USER_DATA = { poe1: 'ExileWorkbench-overlay-poe1', poe2: 'ExileWorkbench-overlay' } as const;

/** The game a start runs, passed as --game= (S24 R21). */
export type E2eGame = keyof typeof USER_DATA;

/** The repo's paths the scenarios use. */
export const e2ePaths = () => {
  const repo = fileURLToPath(new URL('../../../../', import.meta.url));
  const overlay = join(repo, 'apps', 'overlay');
  return {
    repo,
    overlay,
    out: join(repo, '.build', 'e2e'),
    mainJs: join(repo, '.build', 'vendor', 'apt', 'main', 'dist', 'main.js'),
    electronDir: join(overlay, 'node_modules', 'electron'),
    buildLock: join(repo, '.build', 'overlay-build.lock'),
    buildStamp: join(repo, '.build', 'overlay-build.ok'),
  };
};

const runNode = async (args: readonly string[], cwd: string): Promise<number | null> =>
  new Promise((resolve, reject) => {
    const child = spawnTracked(process.execPath, args, { cwd, stdio: 'ignore' });
    child.once('error', reject);
    child.once('close', resolve);
  });

/**
 * build-overlay.mjs once per vitest run for every e2e file: the files run in parallel, and a build rewrites the
 * .build/vendor tree under a running overlay (ENOENT on its static files) or under another build. A cross-process
 * lock serialises the files, and a build this run already finished is reused. Returns the exit code, 0 when reused.
 * `run` is the id the globalSetup provides (testRunId of @exile-workbench/config/testing), one per vitest run.
 */
export const buildOverlay = async (run: string): Promise<number | null> => {
  const paths = e2ePaths();
  mkdirSync(join(paths.repo, '.build'), { recursive: true });
  const swept = sweepHomes();
  if (!swept.ok) {
    process.stderr.write(`e2e: the sweep of old e2e homes failed: ${swept.error}\n`);
  }
  await takeLock(paths.buildLock, BUILD_MS);
  try {
    if (existsSync(paths.buildStamp) && readFileSync(paths.buildStamp, 'utf8') === run) {
      process.stderr.write(`e2e: build-overlay reused, built in this run (${run})\n`);
      return 0;
    }
    process.stderr.write(`e2e: build-overlay runs for run ${run}\n`);
    rmSync(paths.buildStamp, { force: true });
    const code = await runNode([join(paths.overlay, 'build', 'build-overlay.mjs')], paths.repo);
    if (code === 0) {
      writeFileSync(paths.buildStamp, run);
    }
    return code;
  } finally {
    rmSync(paths.buildLock, { force: true });
  }
};

/** The main log's text (mount.ts createMainLog: one `main-<day>.log` per UTC day), '' while none is written. */
const readMainLog = (dir: string): string =>
  existsSync(dir)
    ? readdirSync(dir)
        .filter((name) => MAIN_LOG.test(name))
        .map((name) => readFileSync(join(dir, name), 'utf8'))
        .join('')
    : '';

type Home = {
  /** The --game= flag, or null for a start that names none (a host scenario's own choice). */
  readonly game: E2eGame | null;
  readonly home: string;
  readonly app: string;
  readonly roaming: string;
  readonly auditFile: string;
};

/** A home with the daemon's settings.json and token (X42), and the wrapper app that moves Electron's appData there. */
/** How a start is set up: its tasklist, its flag, and the last choice the choice file holds before it. */
type HomeSetup = {
  readonly tasklist: string | null;
  readonly game: E2eGame | null;
  readonly lastChoice: E2eGame | null;
  readonly mainScript: string;
};

const writeHome = (daemon: FakeDaemon, setup: HomeSetup): Home => {
  const { tasklist, game, lastChoice, mainScript } = setup;
  const paths = e2ePaths();
  const home = mkdtempSync(join(tmpdir(), HOME_PREFIX));
  const roaming = join(home, 'Roaming');
  const data = join(home, 'Local', 'ExileWorkbench');
  const app = join(home, 'app');
  const auditFile = join(home, 'audit.json');
  for (const dir of [roaming, data, app, paths.out]) {
    mkdirSync(dir, { recursive: true });
  }
  writeFileSync(join(data, 'settings.json'), JSON.stringify({ daemon: { port: daemon.port } }));
  writeFileSync(join(data, 'daemon-token'), daemon.token);
  if (lastChoice !== null) {
    // The choice file's shape (game-choice/choice.ts ChoiceSchema), as an earlier start wrote it.
    writeFileSync(join(data, 'overlay-game.json'), JSON.stringify({ v: 1, game: lastChoice }));
  }
  writeFileSync(join(app, 'package.json'), '{"name":"ew-overlay-e2e","main":"main.cjs"}');
  writeFileSync(
    join(app, 'main.cjs'),
    wrapperMain({
      roaming,
      auditFile,
      shotDir: paths.out,
      mainJs: paths.mainJs,
      tasklist,
      hostChoice: game === null,
      mainScript,
    }),
  );
  return { game, home, app, roaming, auditFile };
};

/** Connects CDP to the overlay page, reloads it with KEEP_SOCKETS and waits until EE2's overlay mounted. */
const attachPage = async (stderr: readonly string[], pageScript: string): Promise<Cdp> => {
  const port = await vi.waitFor(
    () => {
      const found = DEVTOOLS.exec(stderr.join(''))?.[1];
      if (found === undefined) {
        throw new Error(`no DevTools port yet: ${stderr.join('').slice(-400)}`);
      }
      return found;
    },
    { timeout: START_MS, interval: 25 },
  );
  const first = await vi.waitFor(async () => overlayPageSocket(port), {
    timeout: START_MS,
    interval: 25,
  });
  // A retry lists the targets again: a failed connect may mean the page's socket URL moved.
  const cdp = await vi.waitFor(
    loggingFailures(
      'the DevTools target list and socket connect',
      async (n) => connectCdp(n === 1 ? first : await overlayPageSocket(port)),
      (line) => {
        process.stderr.write(`e2e: ${line}\n`);
      },
    ),
    CONNECT,
  );
  await cdp.send('Page.enable');
  await cdp.send('Page.addScriptToEvaluateOnNewDocument', {
    source: KEEP_SOCKETS + pageScript,
  });
  await cdp.send('Page.reload');
  await vi.waitFor(
    async () => {
      if ((await cdp.evaluate(PAGE_READY)) !== true) {
        throw new Error(
          `the page is not mounted yet: ${JSON.stringify(await cdp.evaluate(PAGE_STATE))}`,
        );
      }
    },
    { timeout: START_MS, interval: 25 },
  );
  return cdp;
};

/** A hidden capture: its PNG and how many pixels differ from the top-left one (0 = a blank frame). */
export type Shot = { readonly png: Buffer; readonly pixels: number; readonly drawn: number };

/** A running hidden overlay with its CDP session; `stop` ends it and removes its home. */
export type OverlayRun = {
  readonly cdp: Cdp;
  /** The --game= flag this start was given, null for none (the start chose by itself). */
  readonly game: E2eGame | null;
  /** The Electron home and binary, for a test that checks what holds the home. */
  readonly home: string;
  /** The roaming folder Electron's appData points at (the profile's user-data folder lives in it). */
  readonly roaming: string;
  readonly electronExe: string;
  /** The main log's text (`<userData>/logs`), '' while none is written. */
  readonly mainLog: () => string;
  /** The Electron's exit code, null while it runs. */
  readonly exitCode: () => number | null;
  readonly audit: () => Promise<Audit>;
  /** Captures the hidden page to `.build/e2e/<name>.png` once its fonts are in. */
  readonly capture: (name: string) => Promise<Shot>;
  readonly stop: () => Promise<void>;
};

const captureOf =
  (cdp: Cdp) =>
  async (name: string): Promise<Shot> => {
    if (!SHOT_NAME.test(name)) {
      throw new Error(`screenshot name ${name} is not [a-z0-9-]+`);
    }
    const png = join(e2ePaths().out, `${name}.png`);
    const stats = join(e2ePaths().out, `${name}.json`);
    rmSync(png, { force: true });
    rmSync(stats, { force: true });
    await cdp.evaluate(FONTS_READY);
    await cdp.evaluate(`console.log(${JSON.stringify(CAPTURE_MARK + name)})`);
    return vi.waitFor(
      () => {
        const counted = parsed(readFileSync(stats, 'utf8'), ShotStatsSchema, 'shot stats');
        return { png: readFileSync(png), ...counted };
      },
      { timeout: START_MS, interval: 25 },
    );
  };

const runOf = (
  cdp: Cdp,
  home: Home & { readonly electronExe: string; readonly exitCode: () => number | null },
  stop: () => Promise<void>,
): OverlayRun => ({
  cdp,
  game: home.game,
  home: home.home,
  roaming: home.roaming,
  electronExe: home.electronExe,
  exitCode: home.exitCode,
  // A start that names no game logs under whichever profile it chose.
  mainLog: () =>
    Object.values(USER_DATA)
      .map((folder) => readMainLog(join(home.roaming, folder, 'logs')))
      .join(''),
  audit: async () => {
    rmSync(home.auditFile, { force: true });
    await cdp.evaluate(`console.log(${JSON.stringify(AUDIT_MARK)})`);
    return vi.waitFor(() => parsed(readFileSync(home.auditFile, 'utf8'), AuditSchema, 'audit'), {
      timeout: START_MS,
      interval: 25,
    });
  },
  capture: captureOf(cdp),
  stop,
});

/**
 * A run's stop around its `end`: a second call (a test's own stop, then its cleanup's) waits for the first and gives no
 * second clipboard verdict.
 */
const stopperOf = (end: () => Promise<void>, stderr: readonly string[]): (() => Promise<void>) => {
  let ending: Promise<void> | undefined;
  return async () => {
    const first = ending === undefined;
    ending ??= end();
    await ending;
    if (first) {
      assertHostClipboardUntouched(stderr.join(''));
    }
  };
};

const exitOf = async (child: ReturnType<typeof spawnTracked>): Promise<number | null> =>
  new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('close', resolve);
  });

/** Starts the overlay hidden on the fake daemon and attaches to its page once EE2's overlay mounted. */
export const launchOverlay = async (
  daemon: FakeDaemon,
  opts: {
    readonly tasklist?: string;
    /** The --game= flag, poe2 by default; null names none (a host scenario, the real Chromium windows). */
    readonly game?: E2eGame | null;
    readonly lastChoice?: E2eGame;
    /** Scripts that run before main and before the page (wrapper-main.ts hurried). */
    readonly mainScript?: string;
    readonly pageScript?: string;
  } = {},
): Promise<OverlayRun> => {
  const home = writeHome(daemon, {
    tasklist: opts.tasklist ?? null,
    game: opts.game === undefined ? 'poe2' : opts.game,
    lastChoice: opts.lastChoice ?? null,
    mainScript: opts.mainScript ?? '',
  });
  const stderr: string[] = [];
  const binary = electronBinary(e2ePaths().electronDir, (path) => readFileSync(path, 'utf8'));
  const devtools = await devtoolsFlag();
  // cwd outside the home: every helper process would hold its current directory open.
  const child = spawnTracked(
    binary,
    [
      home.app,
      devtools,
      ...SHOWN_PAGE_TIMERS,
      ...(home.game === null ? [] : [`--game=${home.game}`]),
    ],
    // life: tests run side by side, and the child check after one of them ends the overlays of the others.
    { cwd: tmpdir(), stdio: ['ignore', 'ignore', 'pipe'], life: 'driver' },
  );
  child.stderr?.on('data', (chunk: Buffer) => stderr.push(chunk.toString('utf8')));
  const exited = exitOf(child);
  // An Electron that ends (or never starts) before the page attached fails the start at once, with its stderr.
  const endedEarly = exited.then((code) => {
    throw new Error(`electron ended (exit ${String(code)}) before its page attached`);
  });
  // The race above takes the first end; an end after it (the test's own stop) has no one left to fail.
  endedEarly.catch(() => undefined);
  let cdp: Cdp | undefined;
  const stop = stopperOf(async () => {
    cdp?.close();
    await endElectron(child);
    // A killed one may not have exited yet, and its last words are read by then.
    await (isRunning(child) ? undefined : exited);
    await cleanHome(home.home, child, binary);
  }, stderr);
  try {
    cdp = await Promise.race([attachPage(stderr, opts.pageScript ?? ''), endedEarly]);
  } catch (e) {
    process.stderr.write(
      `e2e: the overlay did not start (exit ${String(child.exitCode)}), its stderr: ${stderr.join('').slice(-2000)}\n`,
    );
    // The start's error is the one that counts: a failed cleanup is added to it, never put in its place.
    const cleanup = await stop().then(
      () => null,
      (stopError: unknown) => stopError,
    );
    throw cleanup === null
      ? e
      : new AggregateError([e, cleanup], 'the start and its cleanup failed');
  }

  return runOf(cdp, { ...home, electronExe: binary, exitCode: () => child.exitCode }, stop);
};

const SCRIPT = /<script[^>]*\bsrc="([^"]+)"/u;

/** The module script a built `main/dist/<game>/index.html` loads: APT's and EE2's builds name different bundles. */
export const builtScript = (game: E2eGame): string => {
  const index = join(dirname(e2ePaths().mainJs), game, 'index.html');
  const src = SCRIPT.exec(readFileSync(index, 'utf8'))?.[1];
  if (src === undefined) {
    throw new Error(`${index} loads no script`);
  }
  return src.slice(src.lastIndexOf('/') + 1);
};

/** How a second start on a running overlay's folders ended. */
export type SecondStart = {
  readonly code: number | null;
  /** BrowserWindows its main created (the wrapper's WINDOW_MARK lines). */
  readonly windows: number;
  readonly stderr: string;
};

/**
 * A second hidden start on `run`'s app-data folder (S24 R23, AC22): its own app folder, the same roaming, `--game=<game>`,
 * no DevTools. It is expected to end on its own (the single-instance lock); one still running after START_MS is ended
 * and the call throws.
 */
export const startSecond = async (run: OverlayRun, game: E2eGame): Promise<SecondStart> => {
  const paths = e2ePaths();
  const app = join(run.home, 'app-second');
  mkdirSync(app, { recursive: true });
  writeFileSync(join(app, 'package.json'), '{"name":"ew-overlay-e2e-second","main":"main.cjs"}');
  writeFileSync(
    join(app, 'main.cjs'),
    wrapperMain({
      roaming: run.roaming,
      auditFile: join(run.home, 'audit-second.json'),
      shotDir: paths.out,
      mainJs: paths.mainJs,
      tasklist: null,
    }),
  );
  const stderr: string[] = [];
  const child = spawnTracked(run.electronExe, [app, `--game=${game}`], {
    cwd: tmpdir(),
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  child.stderr?.on('data', (chunk: Buffer) => stderr.push(chunk.toString('utf8')));
  const exited = exitOf(child);
  let cancel = (): void => undefined;
  const late = new Promise<'running'>((resolve) => {
    cancel = createClock().after(START_MS, () => {
      resolve('running');
    });
  });
  const code = await Promise.race([exited, late]);
  cancel();
  if (code === 'running') {
    await endElectron(child);
    throw new Error(
      `the second start still ran after ${String(START_MS)} ms: ${stderr.join('').slice(-800)}`,
    );
  }
  const text = stderr.join('');
  assertHostClipboardUntouched(text);
  return { code, windows: text.split(WINDOW_MARK).length - 1, stderr: text };
};
