// The one launch of the extension's e2e tests (S32 R19): Playwright's bundled Chromium, headless, in a persistent context on a temp profile, with the built extension loaded and the mapped hosts sent to local servers. close ends the browser, then every process still naming the profile, then removes the profile; a profile whose owner process is gone (a killed run) is swept before each launch. Exports withExtension, launchExtension (a file that keeps one browser for all its tests), endBrowser and profileProcesses; HostMap stays module-private until a caller imports it (knip).
import { once } from 'node:events';
import { access, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import {
  killByProfile,
  profilePids,
  PROGRAM_MS,
  removeProfile,
  sweepStaleProfiles,
} from '@exile-workbench/config/testing';
import { DEFAULT_DAEMON_PORT } from '@exile-workbench/contracts';
import { chromium, type BrowserContext } from 'playwright';

/** Host name to a 127.0.0.1 port: each becomes a `MAP <host> 127.0.0.1:<port>` resolver rule. */
type HostMap = Readonly<Record<string, number>>;

export type LaunchedExtension = {
  readonly context: BrowserContext;
  /** The 32-letter id of the loaded extension, read from its service worker's URL. */
  readonly extensionId: string;
  /** The temp profile folder, gone after close. */
  readonly profileDir: string;
  readonly close: () => Promise<void>;
  /** Loopback URLs answered from a port that is none of the run's own servers. */
  readonly strays: () => readonly string[];
};

type LaunchOptions = {
  readonly extensionDir: string;
  readonly hostMap: HostMap;
  /** The run's own loopback servers besides `hostMap`'s (a temp daemon, a recording proxy): any other loopback port a request reaches fails the run. */
  readonly ownPorts?: readonly number[];
};

const PROFILE_PREFIX = 'ew-ext-e2e-';
const EXTENSION_WORKER = /^chrome-extension:\/\/(?<id>[a-p]{32})\//u;

const exists = async (path: string): Promise<boolean> =>
  access(path).then(
    () => true,
    () => false,
  );

/** The pids of every Chromium process whose command line names the profile folder `profileDir`. */
export const profileProcesses = async (profileDir: string): Promise<readonly number[]> =>
  profilePids(basename(profileDir));

/**
 * Ends the browser on `profileDir` and removes the profile. Playwright's close goes first but for 5 s at most: it waits
 * up to 30 s for a browser that does not answer, and the kill after it ends that wait. A kill first orphans a
 * child the browser was starting, which outlives it by seconds (13.12.2026: 3 of 16 closes under load, 0 of 16 this way).
 */
export const endBrowser = async (
  context: BrowserContext | null,
  profileDir: string,
): Promise<void> => {
  const closed = context?.close().catch(() => undefined);
  await Promise.race([closed, once(AbortSignal.timeout(PROGRAM_MS.close), 'abort')]);
  await killByProfile(basename(profileDir));
  // It settles with the exit, which a killed browser may not come to in any test's time (end-process.ts).
  await Promise.race([closed, once(AbortSignal.timeout(PROGRAM_MS.close), 'abort')]);
  await removeProfile(profileDir);
};

const extensionIdOf = async (context: BrowserContext): Promise<string> => {
  const worker =
    context.serviceWorkers()[0] ??
    (await context.waitForEvent('serviceworker', { timeout: PROGRAM_MS.worker }));
  const id = EXTENSION_WORKER.exec(worker.url())?.groups?.['id'];
  if (id === undefined) {
    throw new Error(`the first service worker is no extension's: ${worker.url()}`);
  }
  return id;
};

const LOOPBACK_HOSTS = ['127.0.0.1', 'localhost'] as const;

// A test never touches the live daemon: its default port is aborted unless the run's own server listens there, and every
// loopback answer from a port that is none of the run's own is recorded, for withExtension to fail the run on.
const guardLoopback = async (
  context: BrowserContext,
  own: readonly number[],
): Promise<() => readonly string[]> => {
  if (!own.includes(DEFAULT_DAEMON_PORT)) {
    await context.route(`http://127.0.0.1:${String(DEFAULT_DAEMON_PORT)}/**`, async (route) => {
      await route.abort('connectionrefused');
    });
  }
  const strays: string[] = [];
  context.on('requestfinished', (request) => {
    const url = new URL(request.url());
    if (LOOPBACK_HOSTS.some((host) => host === url.hostname) && !own.includes(Number(url.port))) {
      strays.push(request.url());
    }
  });
  return () => [...strays];
};

// After the run's own maps (the first matching MAP wins), every other name fails to resolve, so no page, extension
// worker or background service of the test browser reaches a real host: Chromium's documented catch-all `MAP * ~NOTFOUND`
// with an EXCLUDE per name that must still resolve (chromium.org, developers, design-documents, network-stack: the
// page that routes all traffic through one server). Loopback stays reachable for the temp daemon and the proxies.
const UNMAPPED_RULES = ['MAP * ~NOTFOUND', 'EXCLUDE localhost', 'EXCLUDE 127.0.0.1'] as const;

const resolverRules = (hostMap: HostMap): string =>
  [
    ...Object.entries(hostMap).map(([host, port]) => `MAP ${host} 127.0.0.1:${String(port)}`),
    ...UNMAPPED_RULES,
  ].join(', ');

/**
 * Starts Playwright's Chromium exactly as S32 R19 names it, with `extensionDir` loaded and `hostMap` mapped. A missing
 * Chromium is a "did not run" failure, never a skip; a failed start ends what it started before it throws.
 */
export const launchExtension = async ({
  extensionDir,
  hostMap,
  ownPorts = [],
}: LaunchOptions): Promise<LaunchedExtension> => {
  const executable = chromium.executablePath();
  if (!(await exists(executable))) {
    throw new Error(
      `did not run: Playwright's Chromium is not installed at ${executable}. Fix: pnpm --filter @exile-workbench/browser-ext exec playwright install chromium`,
    );
  }
  await sweepStaleProfiles(PROFILE_PREFIX);
  const profileDir = await mkdtemp(join(tmpdir(), `${PROFILE_PREFIX}${String(process.pid)}-`));
  const opened: { context: BrowserContext | null } = { context: null };
  const close = async (): Promise<void> => endBrowser(opened.context, profileDir);
  try {
    const context = await chromium.launchPersistentContext(profileDir, {
      channel: 'chromium',
      headless: true,
      ignoreHTTPSErrors: true,
      args: [
        `--disable-extensions-except=${extensionDir}`,
        `--load-extension=${extensionDir}`,
        `--host-resolver-rules=${resolverRules(hostMap)}`,
      ],
    });
    opened.context = context;
    const strays = await guardLoopback(context, [...Object.values(hostMap), ...ownPorts]);
    return { context, extensionId: await extensionIdOf(context), profileDir, close, strays };
  } catch (error) {
    await close();
    throw error;
  }
};

/** Runs `use` on a launched extension and closes it whether `use` answered or threw. */
export const withExtension = async <T>(
  options: LaunchOptions,
  use: (launched: LaunchedExtension) => Promise<T>,
): Promise<T> => {
  const launched = await launchExtension(options);
  try {
    const answer = await use(launched);
    const strays = launched.strays();
    if (strays.length > 0) {
      throw new Error(
        `a request reached a loopback port that is none of the run's own servers: ${strays.join(', ')}. Fix: pass the server's port in ownPorts, or keep the test off that port`,
      );
    }
    return answer;
  } finally {
    await launched.close();
  }
};
