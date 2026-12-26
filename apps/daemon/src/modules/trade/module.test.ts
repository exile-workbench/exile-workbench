// @layer module. The trade module (S3 R3, R25, R26): off with a named reason on a bad contact, the leagues read at start served from memory, the status part.
import { readFixture } from '@exile-workbench/config/testing';
import { parseJson } from '@exile-workbench/contracts';
import {
  SEND_ABORT,
  type Grant,
  type SessionStore,
  type TradeTransport,
  type TransportRequest,
} from '@exile-workbench/trade';
import { fastify } from 'fastify';
import { pino } from 'pino';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { Clock } from '../../adapters/clock.ts';
import type { BaseContext, DaemonView, Peers, TradeContext } from '../../define-module.ts';
import { tradeModule } from './index.ts';
import { useZodProvider } from '../../http/zod-provider.ts';
import { testHubParts } from '../../hub-bus.testing.ts';
import { testSettingsReader } from '../../settings-file.testing.ts';

// A POESESSID of the cookie's form (32 hex): the session route refuses any other (S16 R44).
const SAVED_SESSION = '0123456789abcdef0123456789abcdef';

const SESSION_VALUE = 'fixture-session-value-0123456789';
const CONTACT = 'user@example.com';
const OWN = { id: 'own', account: null, exit: 'direct' } as const;

const TapeSchema = z.object({
  status: z.int(),
  headers: z.record(z.string(), z.string()),
  body: z.string(),
});

// The recorded leagues answer (probe 34 r1.json) as the transport's response.
const leaguesTape = (): z.infer<typeof TapeSchema> => {
  const tape = parseJson(
    readFixture('packages/contracts/fixtures/trade2/r1.json'),
    TapeSchema,
    'r1.json',
  );
  if (!tape.ok) {
    throw new Error('r1.json does not parse');
  }
  return tape.value;
};

const recordingTransport = (sent: TransportRequest[]): TradeTransport => ({
  identity: OWN,
  send: async (req) => {
    sent.push(req);
    const tape = leaguesTape();
    return Promise.resolve({
      ok: true,
      value: {
        status: tape.status,
        headers: tape.headers,
        body: new TextEncoder().encode(tape.body),
      },
    });
  },
});

const fakeSession = (): SessionStore => ({
  save: async () => Promise.resolve({ ok: true, value: undefined }),
  source: async () => Promise.resolve({ ok: true, value: SESSION_VALUE }),
});

const stillClock = {
  nowMs: () => 1_800_000_000_000,
  monoMs: () => 0,
  sleep: async () => Promise.resolve(),
  setTimer: () => () => undefined,
  random: () => 0,
  runId: () => '0'.repeat(32),
} as const satisfies Clock;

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

type Harness = {
  readonly ctx: BaseContext;
  readonly sent: TransportRequest[];
  readonly grants: string[];
  readonly records: number[];
  readonly failures: Error[];
  readonly offs: string[];
  /** S2 R35: the identities a session save told the bank about. */
  readonly changed: string[];
};

const harness = (trade: Partial<TradeContext>): Harness => {
  const sent: TransportRequest[] = [];
  const grants: string[] = [];
  const records: number[] = [];
  const failures: Error[] = [];
  const offs: string[] = [];
  const changed: string[] = [];
  const peers: Peers = {
    game: () => ({ running: null, reportedAtMs: null }),
    recordViolation: () => undefined,
    bankStatus: () => null,
    bankAcquire: async (req): Promise<Grant> => {
      grants.push(req.family);
      return Promise.resolve({ kind: 'granted' });
    },
    bankObserve: () => ({ observed: true, burned: 0 }),
    bankCredentialChanged: (identity) => {
      changed.push(identity);
    },
  };
  const ctx: BaseContext = {
    name: 'trade',
    routes: useZodProvider(fastify()),
    logger: pino({ level: 'silent' }),
    clock: stillClock,
    store: {
      meta: {
        get: () => ({ ok: true, value: null }),
        put: () => undefined,
        putDurable: async () => Promise.resolve(),
      },
      archive: {
        append: async () => {
          records.push(records.length);
          return Promise.resolve({
            ok: true,
            value: { file: 'archive/x.jsonl', offset: 0, length: 1 },
          });
        },
        appendAnswer: unused,
        writable: async () => Promise.resolve(true),
        read: unused,
      },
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
      transports: [recordingTransport(sent)],
      session: fakeSession(),
      ownError: null,
      ninja: null,
      ...trade,
    },
    gameData: { ok: false, error: 'not built' },
    poe2League: () => null,
    ownAccounts: () => [],
    dataDir: 'ew-test-data',
    binDir: 'ew-test-bin',
    ...testHubParts(),
    settingsFile: testSettingsReader(),
    jobs: { define: unused, state: { get: unused, put: unused } },
    status: {
      fail: (error) => {
        failures.push(error);
      },
      off: (reason) => {
        offs.push(reason);
      },
    },
    daemon: { view, stop: () => undefined },
    peers,
  };
  return { ctx, sent, grants, records, failures, offs, changed };
};

const missingSession = (): SessionStore => ({
  save: async () => Promise.resolve({ ok: true, value: undefined }),
  source: async () => Promise.resolve({ ok: false, error: 'missing' }),
});

type Deferred<T> = { readonly promise: Promise<T>; readonly resolve: (value: T) => void };

const deferred = <T>(): Deferred<T> => {
  const d = Promise.withResolvers<T>();
  return { promise: d.promise, resolve: d.resolve };
};

/** True when promise settled within a few ticks. */
const settled = async (promise: Promise<unknown>): Promise<boolean> => {
  const state = { done: false };
  promise.then(
    () => {
      state.done = true;
    },
    () => {
      state.done = true;
    },
  );
  await flush();
  return state.done;
};

const flush = async (): Promise<void> => {
  for (let tick = 0; tick < 50; tick += 1) {
    await Promise.resolve();
  }
};

const signal = (): AbortSignal => new AbortController().signal;

describe('trade module', () => {
  it('a bad contact leaves the module off with a named reason in status and no client', async () => {
    const reason = 'contact is not a plain e-mail';
    const h = harness({ transports: [], ownError: reason });

    const started = await tradeModule.start(h.ctx, { contact: 'not an e-mail' });

    expect(h.offs).toEqual([reason]);
    expect(h.failures).toEqual([]);
    expect(started.provides?.trade2).toBeUndefined();
    // The cookie is stored and was never refused: S1's session reads true even with the module off.
    expect(started.provides?.tradeStatus?.()).toEqual({ session: true, archiveDegraded: false });
    expect(started.stop).toBeUndefined();
    expect(h.sent).toEqual([]);
  });

  it('the leagues list is read once at start and served from memory afterwards', async () => {
    const h = harness({});

    const started = await tradeModule.start(h.ctx, { contact: CONTACT });
    await flush();

    expect(h.failures).toEqual([]);
    expect(h.sent).toEqual([{ method: 'GET', path: '/api/trade2/data/leagues', body: null }]);
    expect(h.grants).toEqual(['trade-data']);
    expect(h.records).toHaveLength(1);
    const trade2 = started.provides?.trade2;
    if (trade2 === undefined) {
      throw new Error('the module provided no client');
    }
    const input = { priority: 'agent', origin: 'test', signal: signal() } as const;
    const first = await trade2.leagues(input);
    const second = await trade2.leagues(input);
    expect(first.ok && first.value.answer.result.map((l) => l.id)).toContain('Standard');
    expect(second.ok && second.value.ageMs).toBe(0);
    // Served from memory: still the one request, the one grant and the one record of the start read.
    expect(h.sent).toHaveLength(1);
    expect(h.grants).toHaveLength(1);
    expect(h.records).toHaveLength(1);
    await started.stop?.();
  });

  it('the status part carries the session verdict and the archive-degraded flag and never the session value or the contact', async () => {
    const h = harness({});

    const started = await tradeModule.start(h.ctx, { contact: CONTACT });
    const tradeStatus = started.provides?.tradeStatus;
    if (tradeStatus === undefined) {
      throw new Error('the module provided no status part');
    }
    // A cookie is stored and nothing refused it yet: S1's boolean reads true before any answer.
    expect(tradeStatus()).toEqual({ session: true, archiveDegraded: false });
    await flush();
    // The start read answered 200: still stored and not refused.
    const part = tradeStatus();
    expect(part).toEqual({ session: true, archiveDegraded: false });
    const text = JSON.stringify(part);
    expect(text).not.toContain(SESSION_VALUE);
    expect(text).not.toContain(CONTACT);
    await started.stop?.();
  });

  it('a route save after a session refusal reads session true again', async () => {
    const refusing: TradeTransport = {
      identity: OWN,
      send: async () =>
        Promise.resolve({
          ok: true,
          value: {
            status: 401,
            headers: { 'content-type': 'application/json' },
            body: new TextEncoder().encode('{"error":{"code":8,"message":"Unauthorized"}}'),
          },
        }),
    };
    const h = harness({ transports: [refusing] });
    const started = await tradeModule.start(h.ctx, { contact: CONTACT });
    await flush();
    // The start read answered 401: the cookie is stored but was refused on its last use.
    expect(started.provides?.trade2?.status().session).toBe('refused');
    expect(started.provides?.tradeStatus?.().session).toBe(false);
    // PROPOSED 11.12.2026: stored but refused reads apart from no cookie at all.
    expect(started.provides?.tradeStatus?.().sessionRefused).toBe(true);
    const saved = await h.ctx.routes.inject({
      method: 'POST',
      url: '/trade/session',
      payload: { poesessid: SAVED_SESSION },
    });
    expect(saved.statusCode).toBe(200);
    // S2 R35: the save reopens what the bank closed on the old cookie.
    expect(h.changed).toEqual(['own']);
    // A new cookie is not the refused one: the client's verdict resets to unknown.
    expect(started.provides?.trade2?.status().session).toBe('unknown');
    expect(started.provides?.tradeStatus?.().session).toBe(true);
    await started.stop?.();
  });

  it('session reads stored and not refused: true from a stored cookie before any answer, false with none, true after a route save', async () => {
    const stored = harness({});
    const withCookie = await tradeModule.start(stored.ctx, { contact: CONTACT });
    expect(withCookie.provides?.tradeStatus?.().session).toBe(true);
    await withCookie.stop?.();

    const none = harness({ session: missingSession() });
    const started = await tradeModule.start(none.ctx, { contact: CONTACT });
    await flush();
    // No cookie: the start read is refused no-session and sends nothing (R4).
    expect(none.sent).toEqual([]);
    expect(started.provides?.tradeStatus?.().session).toBe(false);
    const saved = await none.ctx.routes.inject({
      method: 'POST',
      url: '/trade/session',
      payload: { poesessid: SAVED_SESSION },
    });
    expect(saved.statusCode).toBe(200);
    expect(started.provides?.tradeStatus?.().session).toBe(true);
    await started.stop?.();
  });

  it('a stop aborts the start read in flight with the stopped reason', async () => {
    const held = Promise.withResolvers<AbortSignal>();
    const silent: TradeTransport = {
      identity: OWN,
      send: async (_req, sendSignal) => {
        held.resolve(sendSignal);
        return new Promise<never>(() => undefined);
      },
    };
    const { ctx } = harness({ transports: [silent] });
    const started = await tradeModule.start(ctx, { contact: CONTACT });
    const sent = await held.promise;
    await started.stop?.();
    expect(sent.reason).toBe(SEND_ABORT.stopped);
  });

  it('stop awaits the start read raced against a 2000 ms bound', async () => {
    // The client takes the session source without a signal: a source that never answers holds the read.
    const calls = { n: 0 };
    const stuckSession: SessionStore = {
      save: async () => Promise.resolve({ ok: true, value: undefined }),
      source: async () => {
        calls.n += 1;
        if (calls.n > 1) {
          await new Promise<undefined>(() => undefined);
        }
        return { ok: true, value: SESSION_VALUE };
      },
    };
    const bound = deferred<undefined>();
    const slept: number[] = [];
    const h = harness({ session: stuckSession });
    const ctx = {
      ...h.ctx,
      clock: {
        ...stillClock,
        sleep: async (ms: number) => {
          slept.push(ms);
          return bound.promise;
        },
      },
    };
    const started = await tradeModule.start(ctx, { contact: CONTACT });
    await flush();
    const stopping = started.stop?.() ?? Promise.resolve();
    expect(await settled(stopping)).toBe(true);
    expect(slept).toEqual([2000]);
    bound.resolve(undefined);
  });
});
