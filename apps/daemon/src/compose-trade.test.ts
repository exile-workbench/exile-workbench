// @layer module. S3 R3, R27: the composition root's trade part (own transport, session store, ownError) and the bank's acquire and observe peers.
// eslint-disable-next-line no-restricted-imports -- the test builds and removes its own temp data folder
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Result } from '@exile-workbench/contracts';
import type { SettingsDoc, StoreReadError } from '@exile-workbench/store';
import type { Dpapi } from '@exile-workbench/trade';
import { fastify } from 'fastify';
import { pino } from 'pino';
import { afterEach, describe, expect, it } from 'vitest';
import type { Clock } from './adapters/clock.ts';
import { composeTrade } from './compose-trade.ts';
import { defineModule, type DaemonView } from './define-module.ts';
import { bankModule } from './modules/bank/index.ts';
import { readSettings } from './start/store.ts';
import { TradeSettingsSchema, type ComposedTradeOptions } from './start/trade.ts';
import { useZodProvider } from './http/zod-provider.ts';
import { testHubParts } from './hub-bus.testing.ts';
import { testSettingsReader } from './settings-file.testing.ts';

const CONTACT = 'user@example.com';

const stillClock = {
  nowMs: () => 1_800_000_000_000,
  monoMs: () => 0,
  sleep: async () => Promise.resolve(),
  setTimer: () => () => undefined,
  random: () => 0,
  runId: () => '0'.repeat(32),
} as const satisfies Clock;

/** A reversible fake DPAPI: the blob is the plain bytes reversed. */
const fakeDpapi = (): Dpapi => ({
  protect: (plain) => plain.toReversed(),
  unprotect: (blob) => blob.toReversed(),
});

type Sent = { readonly url: string; readonly cookie: string | undefined };

const harness = (dataDir: string) => {
  const sent: Sent[] = [];
  type RootOptions = Omit<ComposedTradeOptions, 'own' | 'ninja'>;
  const options = (extra: Partial<RootOptions>): RootOptions => ({
    inputs: { transports: [] },
    clock: stillClock,
    dataDir,
    section: { contact: CONTACT },
    version: '0.1.0',
    http: async (url, init) => {
      sent.push({ url, cookie: init.headers?.['Cookie'] });
      return Promise.resolve(new Response('{}', { status: 200 }));
    },
    dpapi: fakeDpapi,
    ...extra,
  });
  return { sent, options };
};

const unused = (): never => {
  throw new Error('not used');
};

const view = (): DaemonView => ({
  version: '0.1.0',
  revision: 'test',
  port: 0,
  uptimeMs: 0,
  ready: true,
  store: null,
  modules: [],
});

const emptyMeta = () => ({
  get: (): Result<string | null, StoreReadError> => ({ ok: true, value: null }),
  put: () => undefined,
  putDurable: async () => Promise.resolve(),
});

describe('compose trade', () => {
  const dirs: string[] = [];
  const tempDir = async (): Promise<string> => {
    const dir = await mkdtemp(join(tmpdir(), 'ew-compose-trade-'));
    dirs.push(dir);
    return dir;
  };
  afterEach(async () => {
    for (const dir of dirs.splice(0)) {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('the build-site transport asks the site alone, with no contact and no cookie', async () => {
    const dataDir = await tempDir();
    const requests: { readonly url: string; readonly headers: unknown }[] = [];
    const http: ComposedTradeOptions['http'] = async (url, init) => {
      requests.push({ url, headers: init.headers });
      return Promise.resolve(new Response('eNrOne', { status: 200 }));
    };
    const { options } = harness(dataDir);
    const ask = async (trade: ReturnType<typeof composeTrade>) => {
      const transport = trade.buildSite?.('pobb.in', () => ({ path: null, host: 'pobb.in' }));
      return transport?.send(
        { method: 'GET', path: '/abc/raw', body: null },
        new AbortController().signal,
      );
    };

    expect((await ask(composeTrade(options({ http }))))?.ok).toBe(true);
    expect(requests).toEqual([
      {
        url: 'https://pobb.in/abc/raw',
        headers: { Accept: 'text/plain, */*;q=0.5', 'User-Agent': 'ExileWorkbench/0.1.0' },
      },
    ]);
  });

  it('a valid contact gives one own transport with identity own and a session store in ctx.trade, a bad or missing contact gives no own transport and a named ownError, and the bank peers acquire and observe reach the bank', async () => {
    const dataDir = await tempDir();

    // The contact survives the settings step through a stub `trade` module carrying the section schema.
    const stub = defineModule({
      name: 'trade',
      dependsOn: [],
      settings: TradeSettingsSchema,
      optional: true,
      register: async () => Promise.resolve({}),
    });
    const doc: SettingsDoc = { v: 1, trade: { contact: CONTACT } };
    const settings = readSettings(dataDir, doc, [stub]);
    expect(settings.ok).toBe(true);
    const section = settings.ok ? settings.value.modules.get('trade') : undefined;

    // Valid contact: one own transport, a session store, no ownError.
    const good = harness(dataDir);
    const trade = composeTrade(good.options({ section }));
    expect(trade.ownError).toBeNull();
    expect(trade.session).not.toBeNull();
    expect(trade.transports).toHaveLength(1);
    const own = trade.transports[0];
    if (own === undefined) {
      throw new Error('no own transport');
    }
    expect(own.identity).toEqual({ id: 'own', account: null, exit: 'direct' });
    expect((await trade.session?.save('abc123'))?.ok).toBe(true);
    const signal = new AbortController().signal;
    const answer = await own.send(
      { method: 'GET', path: '/api/trade2/data/leagues', body: null },
      signal,
    );
    expect(answer.ok).toBe(true);
    expect(good.sent).toHaveLength(1);
    expect(good.sent[0]?.cookie).toBe('POESESSID=abc123');

    // Bad contact, missing contact, DPAPI that does not load: no own transport, a named reason.
    const bad = composeTrade(harness(dataDir).options({ section: { contact: 'a@b@c' } }));
    expect(bad.transports).toHaveLength(0);
    expect(bad.ownError).toBe('Add your e-mail in Configure');
    expect(bad.session).not.toBeNull();
    const missing = composeTrade(harness(dataDir).options({ section: undefined }));
    expect(missing.transports).toHaveLength(0);
    expect(missing.ownError).toBe('Add your e-mail in Configure');
    // M1: a section that fails its schema names the parse failure, not a missing contact.
    const invalid = composeTrade(harness(dataDir).options({ section: { contact: 42 } }));
    expect(invalid.transports).toHaveLength(0);
    expect(invalid.ownError).toMatch(/^trade section invalid in settings\.json: .*contact/su);
    const noDpapi = composeTrade(
      harness(dataDir).options({
        dpapi: () => {
          throw new Error('crypt32 did not load');
        },
      }),
    );
    expect(noDpapi.session).toBeNull();
    expect(noDpapi.transports).toHaveLength(0);
    expect(noDpapi.ownError).toBe('session store: crypt32 did not load');

    // The bank module provides acquire and observe that reach its bank.
    const app = useZodProvider(fastify());
    const started = await bankModule.start(
      {
        name: 'bank',
        routes: app,
        logger: pino({ level: 'silent' }),
        clock: stillClock,
        store: {
          meta: emptyMeta(),
          archive: { append: unused, appendAnswer: unused, writable: unused, read: unused },
          ninja: { insertPass: unused, newest: unused, payloadOf: unused },
          pricing: {
            recordAsk: unused,
            cachedAnswer: unused,
            checksByIds: unused,
            recordMarketWatchRun: unused,
          },
          health: unused,
          marketWatch: { queueView: unused, defer: unused, passTail: unused },
          liquidity: {
            view: unused,
            progress: unused,
            learn: unused,
            consume: unused,
            rebuild: unused,
          },
          reads: { run: unused },
          jobs: {
            insertRun: unused,
            newestRuns: unused,
            newestChanged: unused,
            runsPage: unused,
            getState: unused,
            putState: unused,
          },
          shopWatch: {
            recordPoll: unused,
            newestPolls: unused,
            listings: unused,
            newestAsks: unused,
            judgeInputs: unused,
          },
          salesWatch: { record: unused, newestStamps: unused, salesPage: unused },
        },
        trade: {
          transports: [],
          session: null,
          ownError: null,
          ninja: null,
        },
        gameData: { ok: false, error: 'not built' },
        poe2League: () => null,
        ownAccounts: () => [],
        dataDir: 'ew-test-data',
        binDir: 'ew-test-bin',
        ...testHubParts(),
        settingsFile: testSettingsReader(),
        jobs: { define: unused, state: { get: unused, put: unused } },
        status: { fail: () => undefined, off: () => undefined },
        daemon: { view, stop: () => undefined },
        peers: { game: unused, recordViolation: unused, bankStatus: () => null },
      },
      {},
    );
    const { bankAcquire, bankObserve, bankStatus } = started.provides ?? {};
    const grant = await bankAcquire?.(
      { identity: 'own', family: 'search', priority: 'click', origin: 'test' },
      signal,
    );
    expect(grant).toEqual({ kind: 'granted' });
    const observed = bankObserve?.({
      identity: 'own',
      family: 'search',
      spender: 'own',
      origin: 'test',
      priority: 'click',
      status: 200,
      headers: {},
    });
    expect(typeof observed?.observed).toBe('boolean');
    expect(bankStatus?.()).not.toBeNull();
    await started.stop?.();
    await app.close();
  });
});
