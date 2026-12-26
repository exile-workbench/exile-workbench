// @layer e2e. S32 Task 3 (W10): the platform facts S32 could not verify (A-S32-1, A-S32-2, A-S32-3, A-S32-6), probed with a plain MV3 stub in Playwright's bundled Chromium, headless (S32 R19: no installed Chrome or Edge is started). A refuted assumption fails naming its fallback; the observed values are printed for probe-findings.md.
import { access, mkdir, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  loadScaledMs,
  PROGRAM_MS,
  slotPerFile,
  sweepStaleProfiles,
} from '@exile-workbench/config/testing';
import { chromium, type BrowserContext, type Worker } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { endBrowser } from '../harness/launch.ts';
import { readFiltered, readSeen, startProbeServers, type ProbeServers } from './probe-servers.ts';

const GGG_HOST = 'www.pathofexile.com';
const STUB = join(import.meta.dirname, 'stub-ext');
const PROFILE_PREFIX = 'ew-ext-probe-';
// The profile a killed run left: its owner pid is odd, and Windows gives none such.
const STALE = join(tmpdir(), `${PROFILE_PREFIX}4194303-planted`);
const WAIT_MS = 15_000;
// One probe's own bound: a browser start, its servers and its polls.
const TEST_MS = loadScaledMs(60_000);
const NOT_LOADED = 'the stub did not load: see the first test';

type Probe = {
  servers: ProbeServers | null;
  profileDir: string;
  context: BrowserContext | null;
  worker: Worker | null;
  /** The observed values, printed at the end for probe-findings.md. */
  readonly findings: Record<string, unknown>;
};

const newProbe = (): Probe => ({
  servers: null,
  profileDir: '',
  context: null,
  worker: null,
  findings: {},
});

// The file's one probe state: the servers, the browser and what was observed.
const probe = newProbe();

const exists = async (path: string): Promise<boolean> =>
  access(path).then(
    () => true,
    () => false,
  );

const stubIdOf = (worker: Worker): string => new URL(worker.url()).host;

// The running stub, the servers and the browser context, or a failure naming the first test.
const running = (): { worker: Worker; context: BrowserContext; servers: ProbeServers } => {
  const { worker, context, servers } = probe;
  if (worker === null || context === null || servers === null) {
    throw new Error(NOT_LOADED);
  }
  return { worker, context, servers };
};

slotPerFile();
beforeAll(async () => {
  await mkdir(STALE, { recursive: true });
  await sweepStaleProfiles(PROFILE_PREFIX);
  probe.servers = await startProbeServers(GGG_HOST);
  probe.profileDir = await mkdtemp(join(tmpdir(), `${PROFILE_PREFIX}${String(process.pid)}-`));
}, loadScaledMs(WAIT_MS));

afterAll(async () => {
  if (probe.profileDir !== '') {
    await endBrowser(probe.context, probe.profileDir);
  }
  await probe.servers?.close();
  process.stdout.write(`platform probe findings ${JSON.stringify(probe.findings, null, 2)}\n`);
}, PROGRAM_MS.cleanup);

// Exactly S32 R19's launch.
const launchStub = async (tlsPort: number): Promise<BrowserContext> =>
  chromium.launchPersistentContext(probe.profileDir, {
    channel: 'chromium',
    headless: true,
    ignoreHTTPSErrors: true,
    args: [
      `--disable-extensions-except=${STUB}`,
      `--load-extension=${STUB}`,
      `--host-resolver-rules=MAP ${GGG_HOST} 127.0.0.1:${String(tlsPort)}`,
    ],
  });

describe('platform probe', () => {
  it('the profile of a killed run is swept before this one starts', async () => {
    expect(await exists(STALE)).toBe(false);
  });

  it(
    'the stub extension loads headless in a persistent context and its service worker answers',
    async () => {
      const executable = chromium.executablePath();
      // No Chromium is a did-not-run: a failure that says so, never a skip a main run reads as green.
      if (!(await exists(executable))) {
        throw new Error(
          `did not run: Playwright's Chromium is not installed at ${executable}. Fix: pnpm --filter @exile-workbench/browser-ext exec playwright install chromium`,
        );
      }
      const context = await launchStub(probe.servers?.tlsPort ?? 0).catch((error: unknown) => {
        throw new Error(
          'A-S32-6 refuted: the stub did not load headless. Fallback: none that shows a window; stop and ask',
          { cause: error },
        );
      });
      probe.context = context;
      const worker =
        context.serviceWorkers()[0] ??
        (await context.waitForEvent('serviceworker', { timeout: WAIT_MS }));
      probe.worker = worker;
      probe.findings['A-S32-6 chromium'] = {
        executable,
        version: context.browser()?.version() ?? 'unknown',
        worker: worker.url(),
      };

      expect(worker.url()).toMatch(/^chrome-extension:\/\/[a-p]{32}\/worker\.js$/u);
      await expect(worker.evaluate('typeof chrome.runtime.id')).resolves.toBe('string');
    },
    TEST_MS,
  );

  it(
    'a GET and a POST from the stub worker to a local echo server report the Origin each carried',
    async () => {
      const { worker, servers } = running();
      const base = `http://127.0.0.1:${String(servers.echoPort)}`;
      // Runs in the worker: the worker's own fetch, as the extension's daemon calls will (S32 R7, R12).
      await worker.evaluate(`(async () => {
        await fetch(${JSON.stringify(`${base}/get`)});
        await fetch(${JSON.stringify(`${base}/post`)}, { method: 'POST', body: 'x' });
      })()`);
      const own = `chrome-extension://${stubIdOf(worker)}`;
      const get = servers.echoed.get('GET /get');
      const post = servers.echoed.get('POST /post');
      probe.findings['A-S32-1 origin'] = { get, post, extensionOrigin: own };

      for (const origin of [get, post]) {
        expect(
          origin === 'absent' || origin === own,
          `A-S32-1 refuted: Origin ${String(origin)}. Fallback: daemon calls move into one offscreen document`,
        ).toBe(true);
      }
    },
    TEST_MS,
  );

  it(
    'a stub page on http://127.0.0.1:<random port> reaches the stub onMessageExternal and sender.origin names that port',
    async () => {
      const { worker, context, servers } = running();
      const tab = await context.newPage();
      const ask = async (url: string): Promise<unknown> => {
        await tab.goto(url);
        // The page's own script, as the Hub page will send it (S32 R6).
        return tab.evaluate(`new Promise((resolve) => {
          const runtime = globalThis.chrome?.runtime;
          if (typeof runtime?.sendMessage !== 'function') { resolve('no chrome.runtime.sendMessage on this page'); return; }
          runtime.sendMessage(${JSON.stringify(stubIdOf(worker))}, { kind: 'probe' }, (answer) => {
            resolve(answer ?? 'lastError: ' + String(runtime.lastError?.message));
          });
        })`);
      };
      const loopback = await ask(`http://127.0.0.1:${String(servers.pagePort)}/`);
      const localhost = await ask(`http://localhost:${String(servers.pagePort)}/`);
      await tab.close();
      probe.findings['A-S32-2 externally_connectable'] = {
        port: servers.pagePort,
        loopback,
        localhost,
      };

      expect(
        loopback,
        'A-S32-2 refuted: a page on a random 127.0.0.1 port did not reach the extension. Fallback: named ports 17860 plus a fixed test port',
      ).toMatchObject({ origin: `http://127.0.0.1:${String(servers.pagePort)}` });
    },
    TEST_MS,
  );

  it(
    'a mapped https://www.pathofexile.com/trade/x page fetching /api/trade/search/x is seen by the stub onHeadersReceived with status and x-rate-limit headers, and a fetch to /other on the same host is or is not seen (recorded)',
    async () => {
      const { worker, context } = running();
      const tab = await context.newPage();
      for (const path of ['/trade/x', '/elsewhere']) {
        await tab.goto(`https://${GGG_HOST}${path}`);
        await expect.poll(async () => tab.title(), { timeout: WAIT_MS }).toMatch(/^done /u);
      }
      await tab.close();
      await expect
        .poll(async () => (await readSeen(worker)).some((s) => s.url.endsWith('/search/y')), {
          timeout: WAIT_MS,
        })
        .toBe(true);
      const seen = (await readSeen(worker)).filter((s) => s.url.startsWith(`https://${GGG_HOST}/`));
      const search = seen.find((s) => s.url.endsWith('/api/trade/search/x'));
      probe.findings['A-S32-3 webRequest'] = {
        search: search ?? 'not seen',
        searchFromElsewhere: seen.find((s) => s.url.endsWith('/api/trade/search/y')) ?? 'not seen',
        other: seen.filter((s) => s.url.endsWith('/other')).length,
        apiFilteredListener: await readFiltered(worker),
        allSeen: seen.map(
          (s) => `${s.type} ${s.url} ${String(s.status)} from ${String(s.initiator)}`,
        ),
      };

      expect(
        search,
        'A-S32-3 refuted: the trade search answer was not seen. Fallback: host_permissions widen to https://www.pathofexile.com/*',
      ).toMatchObject({ status: 200 });
      expect(search?.pacing).toContain('x-rate-limit-ip: 5:10:60');
    },
    TEST_MS,
  );
});
