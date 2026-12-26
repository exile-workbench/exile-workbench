// @layer unit. The single-request pipeline (R4, R8, R9, R16-R18, R20, R21) over fake bank, transport, archive and clock.
import { flush, readFixture } from '@exile-workbench/config/testing';
import { parseJson, type Result } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createFakeClock, type FakeClock } from '../testing/fake-clock.ts';
import type {
  Grant,
  TransportFailure,
  TransportRequest,
  TransportResponse,
} from '../bank/types.ts';
import { tapeToResponse } from './fixtures/tape.ts';
import { REQUEST_TIMEOUT_MS, sendOne, type SendDeps, type SendSpec } from './send.ts';
import { APPEND_TIMEOUT_MS, WRITABLE_CHECK_INTERVAL_MS, createClientState } from './state.ts';
import {
  createFakeBank,
  createFakeTransport,
  createMemoryArchive,
  fakeSession,
  silentAnswer,
  type FakeBank,
  type FakeTransport,
  type MemoryArchive,
  type TransportScript,
} from './testing.ts';
import type { RequestKind } from './types.ts';

const RECORDED = 'packages/contracts/fixtures/trade2/';
const SYNTHETIC = 'packages/trade/src/client/fixtures/synthetic/';
const SESSION = 'abc123def456';
const USER_AGENT = 'ExileWorkbench/0.0.0 (contact: user@example.com)';

const tape = (path: string): TransportResponse => {
  const raw = parseJson(readFixture(path), z.unknown(), path);
  if (!raw.ok) {
    throw new Error(`fixture ${path} is not JSON`);
  }
  return tapeToResponse(raw.value);
};

const answerWith =
  (response: TransportResponse): TransportScript =>
  async () =>
    Promise.resolve({ ok: true, value: response });

const failWith =
  (failure: TransportFailure): TransportScript =>
  async () =>
    Promise.resolve({ ok: false, error: failure });

type Harness = {
  readonly deps: SendDeps;
  readonly clock: FakeClock;
  readonly bank: FakeBank;
  readonly transport: FakeTransport;
  readonly archive: MemoryArchive;
  readonly warnings: Readonly<Record<string, unknown>>[];
  readonly writableChecks: { count: number };
};

type HarnessOptions = {
  readonly script?: TransportScript;
  readonly grant?: (req: unknown, signal: AbortSignal) => Promise<Grant>;
  readonly session?: string | null;
  readonly writable?: () => boolean;
};

const harness = (options: HarnessOptions = {}): Harness => {
  const clock = createFakeClock({ wallMs: 1_800_000_000_000 });
  const bank = createFakeBank(options.grant);
  const transport = createFakeTransport(options.script ?? answerWith(tape(`${RECORDED}r3.json`)));
  const archive = createMemoryArchive();
  const warnings: Readonly<Record<string, unknown>>[] = [];
  const writableChecks = { count: 0 };
  const state = createClientState({
    clock: clock.mono,
    archiveWritable: async () => {
      writableChecks.count += 1;
      return Promise.resolve(options.writable?.() ?? false);
    },
  });
  let seq = 0;
  const deps: SendDeps = {
    acquire: bank.acquire,
    observe: bank.observe,
    transport,
    session: fakeSession(options.session === undefined ? SESSION : options.session),
    appendRecord: archive.append,
    state,
    clock: { mono: clock.mono, wall: clock.wall },
    rng: () => {
      seq += 1;
      return `rec-${String(seq)}`;
    },
    userAgent: USER_AGENT,
    log: {
      warn: (fields) => {
        warnings.push(fields);
      },
    },
  };
  return { deps, clock, bank, transport, archive, warnings, writableChecks };
};

const REQUESTS: Readonly<Record<RequestKind, TransportRequest>> = {
  search: { method: 'POST', path: '/api/trade2/search/poe2/Standard', body: '{"query":{}}' },
  fetch: { method: 'GET', path: '/api/trade2/fetch/aa?query=q1', body: null },
  exchange: { method: 'POST', path: '/api/trade2/exchange/Standard', body: '{"query":{}}' },
  leagues: { method: 'GET', path: '/api/trade2/data/leagues', body: null },
  'trade-data': { method: 'GET', path: '/api/trade2/data/stats', body: null },
  history: { method: 'GET', path: '/api/trade2/history/Standard', body: null },
  account: { method: 'GET', path: '/my-account', body: null },
  stash: { method: 'GET', path: '/character-window/get-stash-items', body: null },
} as const;

/** The origin and priority every spec asks with, as the bank observes them back. */
const ASK = { origin: 'test', priority: 'click' } as const;

const spec = <K extends RequestKind>(kind: K, extra: Partial<SendSpec<K>> = {}): SendSpec<K> => ({
  kind,
  ...ASK,
  signal: new AbortController().signal,
  request: REQUESTS[kind],
  league: null,
  queryId: null,
  parentId: null,
  chunk: null,
  namesOwnAccount: false,
  ...extra,
});

const errorOf = <T, E>(result: Result<T, E>): E => {
  if (result.ok) {
    throw new Error('expected an Err');
  }
  return result.error;
};

describe('send', () => {
  it('a missing, empty, semicolon, space or CRLF session is no-session with zero grants, zero transport calls and no part of the value in detail', async () => {
    for (const value of [null, '', 'ab;c', 'ab c', 'ab\r\nX-Evil: 1']) {
      const h = harness({ session: value });
      const out = await sendOne(h.deps, spec('search'));
      const error = errorOf(out.result);
      expect(error).toMatchObject({ kind: 'refused', reason: 'no-session' });
      expect(h.bank.requests).toHaveLength(0);
      expect(h.transport.calls).toHaveLength(0);
      expect(h.archive.attempts).toHaveLength(0);
      const detail = error.kind === 'refused' ? error.detail : '';
      for (const part of (value ?? '').split(/[;\s:]+/u).filter((p) => p.length > 1)) {
        expect(detail).not.toContain(part);
      }
    }
  });

  it('a refused grant is budget with retryAfterMs 4000, a stopped grant is stopped, and each kind asks its own family', async () => {
    const refusedBank = harness({
      grant: async () =>
        Promise.resolve({ kind: 'refused', retryAfterMs: 4000, reason: 'background-wait' }),
    });
    const kinds: RequestKind[] = ['search', 'fetch', 'exchange', 'leagues', 'trade-data'];
    for (const kind of kinds) {
      const out = await sendOne(refusedBank.deps, spec(kind));
      expect(errorOf(out.result)).toEqual({
        kind: 'refused',
        reason: 'budget',
        retryAfterMs: 4000,
        detail: 'background-wait',
      });
    }
    expect(refusedBank.bank.requests.map((r) => r.family)).toEqual([
      'search',
      'fetch',
      'exchange',
      'trade-data',
      'trade-data',
    ]);
    expect(refusedBank.transport.calls).toHaveLength(0);

    const stopped = harness({ grant: async () => Promise.resolve({ kind: 'stopped' }) });
    const out = await sendOne(stopped.deps, spec('search'));
    expect(errorOf(out.result)).toMatchObject({ kind: 'refused', reason: 'stopped' });
    expect(stopped.transport.calls).toHaveLength(0);

    // R16: aborted before a grant asks none, and a stopped grant on an aborted signal is aborted.
    const aborted = new AbortController();
    aborted.abort();
    const early = await sendOne(stopped.deps, spec('search', { signal: aborted.signal }));
    expect(errorOf(early.result)).toMatchObject({ kind: 'transport', cause: 'aborted' });
    expect(stopped.bank.requests).toHaveLength(1);

    const waiting = new AbortController();
    const abortedWait = harness({
      grant: async () => {
        waiting.abort();
        return Promise.resolve({ kind: 'stopped' });
      },
    });
    const late = await sendOne(abortedWait.deps, spec('search', { acquireSignal: waiting.signal }));
    expect(errorOf(late.result)).toMatchObject({ kind: 'transport', cause: 'aborted' });
    expect(abortedWait.transport.calls).toHaveLength(0);
  });

  it('r6.json is observed once with status 400 and its seven headers before the result resolves and a timeout is observed with status null', async () => {
    const r6 = tape(`${RECORDED}r6.json`);
    const h = harness({ script: answerWith(r6) });
    const order: string[] = [];
    const deps: SendDeps = {
      ...h.deps,
      observe: (o) => {
        order.push('observe');
        h.bank.observe(o);
      },
      appendRecord: async (r, signal) => {
        order.push('append');
        return h.archive.append(r, signal);
      },
    };
    const out = await sendOne(deps, spec('fetch'));
    expect(errorOf(out.result)).toMatchObject({ kind: 'trade-error', status: 400 });
    expect(order).toEqual(['observe', 'append']);
    expect(h.bank.observed).toHaveLength(1);
    expect(h.bank.observed[0]).toEqual({
      identity: 'own-test',
      family: 'fetch',
      spender: 'own',
      ...ASK,
      status: 400,
      headers: r6.headers,
    });
    expect(Object.keys(r6.headers)).toHaveLength(7);

    const silent = harness({ script: silentAnswer });
    const pending = sendOne(silent.deps, spec('search'));
    await flush();
    silent.clock.advance(REQUEST_TIMEOUT_MS);
    await pending;
    expect(silent.bank.observed).toHaveLength(1);
    expect(silent.bank.observed[0]?.status).toBeNull();
  });

  it('a silent transport is pending at 29999 ms and resolves timeout at 30000 ms with one archive record', async () => {
    const h = harness({ script: silentAnswer });
    let settled = false;
    const pending = sendOne(h.deps, spec('search')).then((out) => {
      settled = true;
      return out;
    });
    await flush();
    h.clock.advance(REQUEST_TIMEOUT_MS - 1);
    await flush();
    expect(settled).toBe(false);
    h.clock.advance(1);
    const out = await pending;
    expect(errorOf(out.result)).toMatchObject({ kind: 'transport', cause: 'timeout' });
    expect(h.archive.records).toHaveLength(1);
    expect(h.archive.records[0]).toMatchObject({
      outcome: 'timeout',
      status: null,
      durationMs: REQUEST_TIMEOUT_MS,
      body: null,
    });
    expect(out.recordId).toBe('rec-1');
    expect(out.archived).not.toBeNull();
  });

  it('for every outcome class the transport call count equals the grant count', async () => {
    const network = async (): Promise<never> => Promise.reject(new TypeError('fetch failed'));
    const cases: { readonly outcome: string; readonly script: TransportScript }[] = [
      { outcome: 'ok', script: answerWith(tape(`${RECORDED}r3.json`)) },
      {
        outcome: 'challenge',
        script: answerWith(tape(`${SYNTHETIC}synthetic-cf-mitigated-403.json`)),
      },
      { outcome: 'challenge', script: answerWith(tape(`${SYNTHETIC}synthetic-html-403.json`)) },
      { outcome: 'trade-error', script: answerWith(tape(`${RECORDED}r6.json`)) },
      { outcome: 'trade-error', script: answerWith(tape(`${SYNTHETIC}synthetic-429.json`)) },
      { outcome: 'http', script: answerWith(tape(`${SYNTHETIC}synthetic-empty-502.json`)) },
      { outcome: 'shape', script: answerWith(tape(`${SYNTHETIC}synthetic-result-x.json`)) },
      { outcome: 'network', script: network },
      {
        outcome: 'too-large',
        script: failWith({
          kind: 'transport',
          cause: 'too-large',
          status: 200,
          detail: 'limit=33554432',
          retryAfterMs: null,
          headers: { 'x-rate-limit-policy': 'trade-search', 'set-cookie': 'x' },
          bytesRead: 33_554_433,
        }),
      },
      { outcome: 'timeout', script: silentAnswer },
    ];
    for (const c of cases) {
      const h = harness({ script: c.script });
      const pending = sendOne(h.deps, spec('search'));
      await flush();
      h.clock.advance(REQUEST_TIMEOUT_MS);
      await pending;
      expect(h.transport.calls.length, c.outcome).toBe(h.bank.requests.length);
      expect(h.transport.calls, c.outcome).toHaveLength(1);
      expect(
        h.archive.records.map((r) => r.outcome),
        c.outcome,
      ).toEqual([c.outcome]);
      if (c.outcome === 'too-large') {
        expect(h.archive.records[0]).toMatchObject({
          bodyBytes: 33_554_433,
          body: null,
          status: 200,
          responseHeaders: { 'x-rate-limit-policy': 'trade-search' },
        });
        expect(h.bank.observed[0]?.headers).toEqual({
          'x-rate-limit-policy': 'trade-search',
          'set-cookie': 'x',
        });
      }
    }

    // An abort in flight: one send, an `aborted` record with status null.
    const h = harness({ script: silentAnswer });
    const controller = new AbortController();
    const pending = sendOne(h.deps, spec('search', { signal: controller.signal }));
    await flush();
    controller.abort();
    const out = await pending;
    expect(errorOf(out.result)).toMatchObject({ kind: 'transport', cause: 'aborted' });
    expect(h.transport.calls).toHaveLength(h.bank.requests.length);
    expect(h.archive.records[0]).toMatchObject({ outcome: 'aborted', status: null });
  });

  it('a failed or 5000 ms append returns the click answer with archived null and the next background call is archive-down with zero grants, recovery by a click append or a true writable check', async () => {
    let writable = false;
    const h = harness({ writable: () => writable });

    // A failed append: the click still answers, archived null, and the failure is logged.
    h.archive.setMode('fail');
    const failed = await sendOne(h.deps, spec('search'));
    expect(failed.result.ok).toBe(true);
    expect(failed.archived).toBeNull();
    expect(h.warnings).toHaveLength(1);
    expect(h.warnings[0]).toMatchObject({ event: 'trade-archive-append-failed', cause: 'io' });

    const grantsBefore = h.bank.requests.length;
    const refused = await sendOne(h.deps, spec('search', { priority: 'background' }));
    expect(errorOf(refused.result)).toMatchObject({ kind: 'refused', reason: 'archive-down' });
    expect(h.bank.requests).toHaveLength(grantsBefore);

    // Recovery by a successful click append.
    h.archive.setMode('ok');
    const click = await sendOne(h.deps, spec('search'));
    expect(click.archived).not.toBeNull();
    const background = await sendOne(h.deps, spec('search', { priority: 'background' }));
    expect(background.result.ok).toBe(true);

    // An append still running at 5000 ms counts as failed.
    h.archive.setMode('hang');
    let settled = false;
    const hanging = sendOne(h.deps, spec('search')).then((out) => {
      settled = true;
      return out;
    });
    await flush();
    h.clock.advance(APPEND_TIMEOUT_MS - 1);
    await flush();
    expect(settled).toBe(false);
    h.clock.advance(1);
    const timedOut = await hanging;
    expect(timedOut.result.ok).toBe(true);
    expect(timedOut.archived).toBeNull();
    expect(h.warnings.at(-1)).toMatchObject({ cause: 'timeout' });
    const agent = await sendOne(h.deps, spec('search', { priority: 'agent' }));
    expect(errorOf(agent.result)).toMatchObject({ reason: 'archive-down' });

    // Recovery by a true writable check, asked at most once per 60 000 ms.
    h.archive.setMode('ok');
    writable = true;
    h.clock.advance(WRITABLE_CHECK_INTERVAL_MS - 1);
    const early = await sendOne(h.deps, spec('search', { priority: 'background' }));
    expect(errorOf(early.result)).toMatchObject({ reason: 'archive-down' });
    expect(h.writableChecks.count).toBe(0);
    h.clock.advance(1);
    const recovered = await sendOne(h.deps, spec('search', { priority: 'background' }));
    expect(recovered.result.ok).toBe(true);
    expect(h.writableChecks.count).toBe(1);
  });

  it('a one-sender failure on a search is returned with retryAfterMs 5000, observed with spender own and status null, and appends no record', async () => {
    const oneSender: TransportFailure = {
      kind: 'transport',
      cause: 'one-sender',
      status: null,
      detail: 'transport-not-ready',
      retryAfterMs: 5000,
    };
    const h = harness({ script: failWith(oneSender) });
    const out = await sendOne(h.deps, spec('search'));
    expect(errorOf(out.result)).toEqual(oneSender);
    expect(out.archived).toBeNull();
    expect(out.recordId).toBeNull();
    expect(h.bank.observed).toEqual([
      { identity: 'own-test', family: 'search', spender: 'own', ...ASK, status: null, headers: {} },
    ]);
    expect(h.archive.attempts).toHaveLength(0);
    expect(h.deps.state.status().sent.search).toBe(0);
    expect(h.transport.identity.exit).toBe('direct');
  });

  it('an aborted acquire signal asks no grant, and an abort during the grant sends nothing and observes the grant with status null', async () => {
    const stopped = new AbortController();
    stopped.abort();
    const h = harness();
    const out = await sendOne(h.deps, spec('fetch', { acquireSignal: stopped.signal }));
    expect(errorOf(out.result)).toMatchObject({ kind: 'transport', cause: 'aborted' });
    expect(h.bank.requests).toHaveLength(0);
    expect(h.transport.calls).toHaveLength(0);

    const caller = new AbortController();
    const late = harness({
      grant: async () => {
        caller.abort();
        return Promise.resolve({ kind: 'granted' });
      },
    });
    const lateOut = await sendOne(late.deps, spec('search', { signal: caller.signal }));
    expect(errorOf(lateOut.result)).toMatchObject({ kind: 'transport', cause: 'aborted' });
    expect(late.bank.requests).toHaveLength(1);
    expect(late.transport.calls).toHaveLength(0);
    expect(late.bank.observed.map((o) => o.status)).toEqual([null]);
    expect(late.archive.attempts).toHaveLength(0);
  });
});
