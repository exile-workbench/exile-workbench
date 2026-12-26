// @layer module. S27 R17 / AC9: the one retry on home after a granted non-home identity sent nothing, lost its transport or met an answer that is not GGG's, over fake transports, a fake bank and a fake archive.
import type { Result } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import type {
  AcquireHooks,
  Grant,
  TransportFailure,
  TransportIdentity,
  TransportResponse,
} from '../bank/types.ts';
import { createFakeClock } from '../testing/fake-clock.ts';
import { createTrade2Client, type Trade2ClientDeps } from './create.ts';
import { fakeClientDeps } from './games.testing.ts';
import { transportFailure } from './send-timed.ts';
import {
  createFakeBank,
  createFakeTransport,
  createMemoryArchive,
  fakeSession,
  silentAnswer,
  type TransportScript,
} from './testing.ts';

type Answer = Result<TransportResponse, TransportFailure>;

const LEAGUE = 'Rise of the Abyssal';
const BODY = '{"query":{"status":{"option":"securable"},"stats":[]}}';
const OWN: TransportIdentity = { id: 'own', account: 'home#1', exit: 'direct' } as const;
const A1: TransportIdentity = { id: 'a-1', account: 'x#1', exit: 'proxied' } as const;
const SESSION = 'fixture0session';
const TIMEOUT_MS = 30_000;
const GRANTED: Grant = { kind: 'granted' } as const;

const answer = (
  status: number,
  headers: Readonly<Record<string, string>>,
  body = '<html></html>',
): Answer => ({ ok: true, value: { status, headers, body: new TextEncoder().encode(body) } });

const FOUND = answer(
  200,
  { 'content-type': 'application/json' },
  '{"id":"q1","result":[],"total":0}',
);
const CHALLENGE = answer(403, { 'cf-mitigated': 'challenge' });

const failed = (cause: TransportFailure['cause'], status: number | null = null): Answer => ({
  ok: false,
  error: { ...transportFailure(cause, cause), status },
});

const always =
  (sent: Answer): TransportScript =>
  async () =>
    Promise.resolve(sent);

const rigOf = (
  o: {
    readonly local?: TransportScript;
    readonly home?: TransportScript;
    readonly choose?: readonly string[];
    readonly session?: string | null;
    readonly homeGrant?: Grant;
    readonly onHomeAsked?: () => void;
  } = {},
) => {
  const clock = createFakeClock({ wallMs: 1_800_000_000_000 });
  const home = createFakeTransport(o.home ?? always(FOUND), OWN);
  const local = createFakeTransport(o.local ?? always(CHALLENGE), A1);
  const archive = createMemoryArchive();
  const bank = createFakeBank(async (req) => {
    if (req.identity !== 'own') {
      return Promise.resolve(GRANTED);
    }
    o.onHomeAsked?.();
    return Promise.resolve(o.homeGrant ?? GRANTED);
  });
  const hooks: (AcquireHooks | undefined)[] = [];
  const session = fakeSession(o.session === undefined ? SESSION : o.session);
  const reads = { session: 0 };
  const deps: Trade2ClientDeps = {
    ...fakeClientDeps({ transport: home, bank, archive, clock }),
    acquire: async (req, signal, asked) => {
      hooks.push(asked);
      return bank.acquire(req, signal);
    },
    others: [local],
    choose: () => o.choose ?? ['a-1'],
    session: async () => {
      reads.session += 1;
      return session();
    },
  };
  return {
    client: createTrade2Client(deps),
    clock,
    archive,
    hooks,
    reads,
    seen: () => ({
      asked: bank.requests.map((r) => r.identity),
      observed: bank.observed.map((r) => r.identity),
      sent: [...local.calls.map(() => 'a-1'), ...home.calls.map(() => 'own')],
      recorded: archive.records.map((r) => [r.identity, r.outcome]),
    }),
  };
};

const inputOf = (
  o: { readonly signal?: AbortSignal; readonly priority?: 'click' | 'background' } = {},
) => ({
  priority: o.priority ?? 'click',
  origin: 'panel',
  signal: o.signal ?? new AbortController().signal,
  league: LEAGUE,
  body: BODY,
});

const A1_ONLY = { asked: ['a-1'], sent: ['a-1'] } as const;
const HTML = { 'content-type': 'text/html; charset=utf-8' } as const;
const JSON_TYPE = { 'content-type': 'application/json' } as const;
const PAGE = answer(200, JSON_TYPE, '{"result":[]}');
const BUDGET: Grant = { kind: 'refused', reason: 'gated', retryAfterMs: 5 } as const;

const gggError = (status: number): Answer =>
  answer(status, JSON_TYPE, '{"error":{"code":1,"message":"no"}}');

/** Each case: its name, what a-1's send ends as, and the outcome its record names (null = nothing sent). */
const RETRIED: readonly (readonly [string, TransportScript, string | null])[] = [
  ['a one-sender refusal', always(failed('one-sender')), null],
  ['a network failure', always(failed('network')), 'network'],
  ['a transport that throws', async () => Promise.reject(new Error('lost')), 'network'],
  ['a cf-mitigated answer', always(answer(200, { 'CF-Mitigated': 'challenge' })), 'challenge'],
  ['an HTML 403', always(answer(403, HTML)), 'challenge'],
  ['an HTML 503', always(answer(503, HTML)), 'http'],
] as const;

const NEVER: readonly (readonly [string, Answer])[] = [
  ['an abort', failed('aborted')],
  ['a timeout', failed('timeout')],
  ['a too-large answer', failed('too-large', 200)],
  ['a redirect', failed('http', 302)],
  ['a body lost after a status', failed('network', 429)],
  ["GGG's 401", gggError(401)],
  ["GGG's 403", gggError(403)],
  ["GGG's 429", gggError(429)],
  ["GGG's 503", gggError(503)],
  ['an HTML 500', answer(500, HTML)],
] as const;

const fetchInput = (count: number) => ({
  ...inputOf(),
  queryId: 'q1',
  ids: Array.from({ length: count }, (_, n) => `id${String(n).padStart(2, '0')}`),
  parentId: null,
});

const countOf = (names: readonly string[]) => ({
  local: names.filter((n) => n === 'a-1').length,
  home: names.filter((n) => n === 'own').length,
});

describe('home retry', () => {
  it.each(RETRIED)(
    '%s on a-1 is retried once on own, one record per sent attempt',
    async (_name, local, outcome) => {
      const rig = rigOf({ local });
      expect(await rig.client.search(inputOf())).toMatchObject({
        ok: true,
        archived: { offset: outcome === null ? 0 : 1 },
      });
      expect(rig.seen()).toEqual({
        asked: ['a-1', 'own'],
        observed: ['a-1', 'own'],
        sent: ['a-1', 'own'],
        recorded: [...(outcome === null ? [] : [['a-1', outcome]]), ['own', 'ok']],
      });
      expect(new Set(rig.archive.records.map((r) => r.id)).size).toBe(rig.archive.records.length);
    },
  );

  it.each(NEVER)('%s on a-1 is never retried', async (_name, sent) => {
    const rig = rigOf({ local: always(sent) });
    expect(await rig.client.search(inputOf())).toMatchObject({ ok: false });
    expect(rig.seen()).toMatchObject(A1_ONLY);
    expect(rig.archive.records).toHaveLength(1);
  });

  it("the send's own timeout on a-1 is never retried", async () => {
    const silent = rigOf({ local: silentAnswer });
    const pending = silent.client.search(inputOf());
    await silent.clock.advanceSettled(TIMEOUT_MS);
    expect(await pending).toMatchObject({ ok: false, error: { cause: 'timeout' } });
    expect(silent.seen()).toMatchObject(A1_ONLY);
  });

  it('a second failure on own is the answer, and a request first sent on own is never retried', async () => {
    const again = rigOf({ home: always(CHALLENGE) });
    expect(await again.client.search(inputOf())).toMatchObject({
      ok: false,
      error: { cause: 'challenge' },
      archived: { offset: 1 },
    });
    expect(again.seen()).toMatchObject({ asked: ['a-1', 'own'], sent: ['a-1', 'own'] });

    const first = rigOf({ home: always(failed('network')), choose: ['own', 'a-1'] });
    expect(await first.client.search(inputOf())).toMatchObject({ ok: false });
    expect(first.seen()).toMatchObject({ asked: ['own'], sent: ['own'] });
  });

  it('a request whose signal or acquire signal is done asks own nothing, its session included', async () => {
    const caller = new AbortController();
    const aborting = rigOf({
      local: async () => {
        caller.abort();
        return Promise.resolve(failed('network'));
      },
    });
    const gone = await aborting.client.search(inputOf({ signal: caller.signal }));
    expect(gone).toMatchObject({ ok: false });

    const stop = new AbortController();
    const stopping = rigOf({
      local: async () => {
        stop.abort();
        return Promise.resolve(failed('network'));
      },
    });
    const left = await stopping.client.search({ ...inputOf(), acquireSignal: stop.signal });
    expect(left).toMatchObject({ ok: false, error: { cause: 'network' } });
    for (const rig of [aborting, stopping]) {
      expect(rig.seen()).toMatchObject(A1_ONLY);
      expect(rig.reads.session).toBe(0);
    }
  });

  it('a request withdrawn while own is asked answers its sent and recorded first attempt', async () => {
    for (const homeGrant of [{ kind: 'stopped' }, GRANTED] as const) {
      const run = new AbortController();
      const rig = rigOf({
        local: always(failed('network')),
        homeGrant,
        onHomeAsked: () => {
          run.abort();
        },
      });
      expect(await rig.client.search(inputOf({ signal: run.signal }))).toMatchObject({
        ok: false,
        error: { cause: 'network' },
        archived: { offset: 0 },
      });
      expect(rig.seen()).toMatchObject({ asked: ['a-1', 'own'], sent: ['a-1'] });
    }
  });

  it('a request withdrawn with nothing sent at all is aborted, never one-sender, and a fetch of it answers its ids unasked with no error', async () => {
    const before = new AbortController();
    const early = rigOf({
      local: async () => {
        before.abort();
        return Promise.resolve(failed('one-sender'));
      },
    });
    const during = new AbortController();
    const late = rigOf({
      local: always(failed('one-sender')),
      homeGrant: BUDGET,
      onHomeAsked: () => {
        during.abort();
      },
    });
    const aborted = { ok: false, error: { cause: 'aborted' }, archived: null };
    expect(await early.client.search({ ...inputOf(), acquireSignal: before.signal })).toMatchObject(
      aborted,
    );
    expect(await late.client.search({ ...inputOf(), acquireSignal: during.signal })).toMatchObject(
      aborted,
    );

    const withdrawn = new AbortController();
    const fetching = rigOf({
      local: async () => {
        withdrawn.abort();
        return Promise.resolve(failed('one-sender'));
      },
    });
    const input = { ...fetchInput(1), acquireSignal: withdrawn.signal };
    expect(await fetching.client.fetch(input)).toMatchObject({
      ok: true,
      value: { complete: false, unasked: ['id00'], error: null },
    });
  });

  it("with the first attempt sent, own's missing cookie, its bank's refusal or stop, its guard and a closed archive answer that attempt with its record", async () => {
    const closed = rigOf();
    closed.archive.setMode('fail');
    const background = inputOf({ priority: 'background' });
    expect(await closed.client.search(background)).toMatchObject({ error: { cause: 'challenge' } });
    const cookieless = rigOf({ session: null });
    const full = rigOf({ homeGrant: BUDGET });
    const stopped = rigOf({ homeGrant: { kind: 'stopped' } });
    const guarded = rigOf({ home: always(failed('one-sender')) });
    for (const rig of [cookieless, full, stopped, guarded]) {
      expect(await rig.client.search(inputOf())).toMatchObject({
        ok: false,
        error: { cause: 'challenge' },
        archived: { offset: 0 },
      });
      expect(rig.seen().recorded).toEqual([['a-1', 'challenge']]);
    }
    expect(closed.seen()).toMatchObject(A1_ONLY);
    expect(cookieless.seen()).toMatchObject(A1_ONLY);
    for (const rig of [full, stopped]) {
      expect(rig.seen()).toMatchObject({ asked: ['a-1', 'own'], sent: ['a-1'] });
    }
  });

  it("with nothing sent by the first attempt, own's missing cookie, its bank's refusal and its guard are the answer", async () => {
    const local = always(failed('one-sender'));
    const cookieless = rigOf({ local, session: null });
    expect(await cookieless.client.search(inputOf())).toMatchObject({
      error: { reason: 'no-session' },
    });
    const full = rigOf({ local, homeGrant: BUDGET });
    expect(await full.client.search(inputOf())).toMatchObject({
      error: { reason: 'budget', retryAfterMs: 5 },
    });
    const guarded = rigOf({ local, home: always(failed('one-sender')) });
    expect(await guarded.client.search(inputOf())).toMatchObject({
      error: { cause: 'one-sender' },
    });
    for (const rig of [cookieless, full, guarded]) {
      expect(rig.seen().recorded).toEqual([]);
    }
  });

  it("the bank's admission hooks run for the first grant only", async () => {
    const rig = rigOf();
    const onGranted = (): void => undefined;
    await rig.client.fetch({ ...fetchInput(1), onGranted });
    expect(rig.seen().asked).toEqual(['a-1', 'own']);
    expect(rig.hooks).toEqual([{ onGranted }, undefined]);
  });
});

describe('home retry of a fetch', () => {
  it.each([
    ['challenged', CHALLENGE],
    ['not ready itself', failed('one-sender')],
    ['lost', failed('network')],
  ] as const)(
    'a-1 always %s: the first chunk asks it once and the later chunks of the call go on own only',
    async (_name, sent) => {
      const rig = rigOf({ local: always(sent), home: always(PAGE) });
      const fetched = await rig.client.fetch(fetchInput(45));
      expect(fetched).toMatchObject({ ok: true, value: { complete: true, unasked: [] } });
      expect(countOf(rig.seen().asked)).toEqual({ local: 1, home: 5 });
      expect(countOf(rig.seen().sent)).toEqual({ local: 1, home: 5 });
      await rig.client.fetch(fetchInput(1));
      expect(countOf(rig.seen().asked).local).toBe(2);
    },
  );

  it('a challenge on own after the retry stops the run: no chunk after it is asked', async () => {
    const rig = rigOf({ home: always(CHALLENGE) });
    expect(await rig.client.fetch(fetchInput(45))).toMatchObject({
      ok: false,
      error: { cause: 'challenge' },
    });
    expect(rig.seen().asked).toEqual(['a-1', 'own']);
  });

  it('a chunk whose first attempt was challenged and whose retry own refuses stops the run as a challenge', async () => {
    const rig = rigOf({ homeGrant: BUDGET });
    expect(await rig.client.fetch(fetchInput(45))).toMatchObject({
      ok: false,
      error: { cause: 'challenge' },
    });
    expect(rig.seen().asked).toEqual(['a-1', 'own']);
  });
});
