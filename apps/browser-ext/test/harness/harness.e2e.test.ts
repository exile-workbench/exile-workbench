// @layer e2e. S32 R18 (the stub pages), R19, AC19: every launch is Playwright's Chromium through launchPersistentContext, headless, channel chromium; the mapped GGG host answers the stub pages' search and fetch with the recorded pacing headers; a temp daemon runs on port 0 over a temp data folder; and nothing the harness started outlives its scope, whether the test passed or threw.
import { access } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import {
  loadScaledMs,
  LOOPBACK_TIMEOUT_MS,
  loopbackFetch,
  slotPerTest,
} from '@exile-workbench/config/testing';
import { chromium, type BrowserContext } from 'playwright';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  rateLimitedAnswer,
  STUB_PAGES,
  tradeAnswer,
  tradeRoutes,
  type Game,
} from '../fixtures/stubs/answers.ts';
import { builtExtension } from './build.ts';
import { startTempDaemon, withTempDaemon, type TempDaemon } from './daemon.ts';
import { profileProcesses, withExtension } from './launch.ts';
import { startTlsServer, type TlsServer } from './tls-server.ts';

const GGG_HOST = 'www.pathofexile.com';
const SETUP_MS = loadScaledMs(30_000);
const TEST_MS = loadScaledMs(60_000);
const PAGE_MS = 15_000;
const FORCED = 'forced failure inside the harness';
// Hosts no test maps: a reserved name, a .localhost name (Chromium answers those with loopback on its own, no DNS),
// and a real-looking public one. None may resolve inside the test browser.
const UNMAPPED_HOSTS = ['unmapped.localhost', 'unmapped.example.invalid', 'example.com'] as const;

const exists = async (path: string): Promise<boolean> =>
  access(path).then(
    () => true,
    () => false,
  );

type Run = { extensionDir: string; servers: TlsServer[] };
// The run's built extension and the file's two stub servers (plain and with the PoE1 search answering 429).
const newRun = (): Run => ({ extensionDir: '', servers: [] });
const run = newRun();

const server = (index: number): TlsServer => {
  const found = run.servers[index];
  if (found === undefined) {
    throw new Error('the stub servers did not start: see beforeAll');
  }
  return found;
};

// Opens a game's stub page on the mapped host, waits for its two requests, answers each API answer's headers by path.
const visit = async (context: BrowserContext, game: Game) => {
  const page = await context.newPage();
  const headers = new Map<string, Readonly<Record<string, string>>>();
  page.on('response', (response) => {
    headers.set(new URL(response.url()).pathname, response.headers());
  });
  await page.goto(`https://${GGG_HOST}${STUB_PAGES[game]}`);
  const title = await vi.waitFor(
    async () => {
      const now = await page.title();
      expect(now).toMatch(/^done /u);
      return now;
    },
    { timeout: PAGE_MS, interval: 25 },
  );
  await page.close();
  return { title, headers };
};

beforeAll(async () => {
  run.extensionDir = await builtExtension();
  run.servers = [
    await startTlsServer(tradeRoutes(), GGG_HOST),
    await startTlsServer(tradeRoutes({ limitedSearch: 'poe1' }), GGG_HOST),
  ];
}, SETUP_MS);

afterAll(async () => {
  await Promise.all(run.servers.map(async (s) => s.close()));
});

// Alone in the file: it counts every launch.
// Kept at this level for the browser's launch, its host map and what an end leaves behind.
describe('harness launch', () => {
  slotPerTest();
  it(
    'a launch spy records headless true, channel chromium and the three R19 args for every launch, the built extension loads with a 32-letter id, and close leaves no process of the profile and no profile folder',
    async ({ onTestFinished }) => {
      const spy = vi.spyOn(chromium, 'launchPersistentContext');
      onTestFinished(() => {
        spy.mockRestore();
      });
      const profiles: string[] = [];
      for (const port of [server(0).port, server(1).port]) {
        await withExtension(
          { extensionDir: run.extensionDir, hostMap: { [GGG_HOST]: port } },
          async (launched) => {
            profiles.push(launched.profileDir);
            expect(launched.extensionId).toMatch(/^[a-p]{32}$/u);
            // The positive control of the process check below: the running browser is seen.
            expect((await profileProcesses(launched.profileDir)).length).toBeGreaterThan(0);
          },
        );
      }

      expect(spy).toHaveBeenCalledTimes(2);
      for (const [index, [dir, options]] of spy.mock.calls.entries()) {
        expect(dir).toBe(profiles[index]);
        expect(options).toMatchObject({
          channel: 'chromium',
          headless: true,
          ignoreHTTPSErrors: true,
        });
        expect(options?.args).toEqual([
          `--disable-extensions-except=${run.extensionDir}`,
          `--load-extension=${run.extensionDir}`,
          // Pinned with the unmapped-host catch-all (launch.ts UNMAPPED_RULES): no name outside hostMap resolves.
          `--host-resolver-rules=MAP ${GGG_HOST} 127.0.0.1:${String(server(index).port)}, MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1`,
        ]);
      }
      for (const profile of profiles) {
        expect(await profileProcesses(profile)).toEqual([]);
        expect(await exists(profile)).toBe(false);
      }
    },
    TEST_MS,
  );
});

describe.concurrent('harness', () => {
  slotPerTest();
  it(
    "the mapped host answers the trade and trade2 stub pages' search and fetch with the recorded pacing headers, and the 429 case with the recorded 429 headers",
    async () => {
      await withExtension(
        { extensionDir: run.extensionDir, hostMap: { [GGG_HOST]: server(0).port } },
        async ({ context }) => {
          const poe1 = await visit(context, 'poe1');
          const poe2 = await visit(context, 'poe2');

          expect([poe1.title, poe2.title]).toEqual(['done 200 200', 'done 200 200']);
          expect(poe1.headers.get('/api/trade/search/Standard')).toMatchObject(
            tradeAnswer('poe1', 'search').headers,
          );
          expect(poe1.headers.get('/api/trade/fetch/stub1,stub2')).toMatchObject(
            tradeAnswer('poe1', 'fetch').headers,
          );
          expect(poe2.headers.get('/api/trade2/search/poe2/Standard')).toMatchObject(
            tradeAnswer('poe2', 'search').headers,
          );
          expect(poe2.headers.get('/api/trade2/fetch/stub1,stub2')).toMatchObject(
            tradeAnswer('poe2', 'fetch').headers,
          );
        },
      );
      expect(tradeAnswer('poe1', 'search').headers).toMatchObject({
        'x-rate-limit-policy': 'trade-search-request-limit',
        'x-rate-limit-rules': 'Account,Ip',
      });
      expect(server(0).requests).toEqual(
        expect.arrayContaining([
          { method: 'POST', path: '/api/trade/search/Standard' },
          { method: 'GET', path: '/api/trade/fetch/stub1,stub2?query=stubquery' },
          { method: 'POST', path: '/api/trade2/search/poe2/Standard' },
          { method: 'GET', path: '/api/trade2/fetch/stub1,stub2?query=stubquery' },
        ]),
      );

      await withExtension(
        { extensionDir: run.extensionDir, hostMap: { [GGG_HOST]: server(1).port } },
        async ({ context }) => {
          const limited = await visit(context, 'poe1');

          expect(limited.title).toBe('done 429 200');
          expect(limited.headers.get('/api/trade/search/Standard')).toMatchObject(
            rateLimitedAnswer().headers,
          );
        },
      );
      expect(rateLimitedAnswer().headers).toMatchObject({ 'retry-after': '60' });
    },
    TEST_MS,
  );

  it(
    'a host the run did not map never resolves inside the test browser: a page fetch to it rejects with net::ERR_NAME_NOT_RESOLVED, while the mapped host still answers',
    async () => {
      await withExtension(
        { extensionDir: run.extensionDir, hostMap: { [GGG_HOST]: server(0).port } },
        async ({ context }) => {
          const page = await context.newPage();
          const failures = new Map<string, string>();
          page.on('requestfailed', (request) => {
            failures.set(new URL(request.url()).hostname, request.failure()?.errorText ?? '');
          });
          await page.goto(`https://${GGG_HOST}${STUB_PAGES.poe1}`);
          const outcomes: string[] = [];
          for (const host of UNMAPPED_HOSTS) {
            // The page's own fetch (a string evaluated in the page), not the test process's.
            const url = `https://${host}/`;
            const outcome: string = await page.evaluate(
              `fetch('${url}', { mode: 'no-cors' }).then(() => 'answered', () => 'rejected')`,
            );
            outcomes.push(`${url} ${outcome}`);
          }

          expect(outcomes).toEqual(UNMAPPED_HOSTS.map((h) => `https://${h}/ rejected`));
          expect(Object.fromEntries(failures)).toEqual(
            Object.fromEntries(UNMAPPED_HOSTS.map((h) => [h, 'net::ERR_NAME_NOT_RESOLVED'])),
          );
          // The positive control: the mapped host resolves to the run's stub server.
          const mapped: number = await page.evaluate(
            `fetch('https://${GGG_HOST}${STUB_PAGES.poe1}').then((r) => r.status)`,
          );
          expect(mapped).toBe(200);
        },
      );
    },
    TEST_MS,
  );

  it(
    'a browser that does not answer the close is ended after the bound, and its profile is removed',
    async () => {
      const seen = { profile: '' };
      await withExtension(
        { extensionDir: run.extensionDir, hostMap: {} },
        async ({ context, profileDir }) => {
          seen.profile = profileDir;
          // The positive control: the running browser is seen.
          expect((await profileProcesses(profileDir)).length).toBeGreaterThan(0);
          const close = context.close.bind(context);
          const gone = new Promise<void>((resolve) => {
            context.once('close', () => {
              resolve();
            });
          });
          // The close of a browser that does not answer settles only once something else ended it.
          vi.spyOn(context, 'close').mockImplementation(async () => {
            await gone;
            await close();
          });
        },
      );

      expect(await profileProcesses(seen.profile)).toEqual([]);
      expect(await exists(seen.profile)).toBe(false);
    },
    TEST_MS,
  );

  it(
    'a temp daemon starts on port 0 over a temp data folder and answers /status, and stop ends it and removes the folder',
    async () => {
      const daemon = await startTempDaemon();
      try {
        expect(daemon.port).toBeGreaterThan(0);
        expect(daemon.port).not.toBe(17_860);
        expect(daemon.dataDir.startsWith(tmpdir())).toBe(true);
        expect(daemon.token).toMatch(/^[0-9a-f]{64}$/u);
        const status = await loopbackFetch(daemon.port, '/status', {
          signal: AbortSignal.timeout(LOOPBACK_TIMEOUT_MS),
        });
        expect(status.status).toBe(200);
      } finally {
        await daemon.stop();
      }

      expect(daemon.child.exitCode ?? daemon.child.signalCode).not.toBeNull();
      expect(await exists(daemon.dataDir)).toBe(false);
    },
    TEST_MS,
  );

  it(
    'a test that throws inside the harness leaves no daemon process, no browser process of its profile and no temp folder',
    async () => {
      const seen: { daemon: TempDaemon | null; profile: string; running: readonly number[] } = {
        daemon: null,
        profile: '',
        running: [],
      };
      const failing = withTempDaemon(async (daemon) => {
        seen.daemon = daemon;
        return withExtension(
          { extensionDir: run.extensionDir, hostMap: { [GGG_HOST]: server(0).port } },
          async (launched) => {
            seen.profile = launched.profileDir;
            seen.running = await profileProcesses(launched.profileDir);
            throw new Error(FORCED);
          },
        );
      });

      await expect(failing).rejects.toThrow(FORCED);
      expect(seen.running.length).toBeGreaterThan(0);
      expect(await profileProcesses(seen.profile)).toEqual([]);
      expect(await exists(seen.profile)).toBe(false);
      expect(seen.daemon?.child.exitCode ?? seen.daemon?.child.signalCode).not.toBeNull();
      expect(await exists(seen.daemon?.dataDir ?? '')).toBe(false);
    },
    TEST_MS,
  );
});
