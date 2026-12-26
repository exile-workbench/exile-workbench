// @layer unit. The leagues and trade-data memory cache (R26, AC27) over `sendOne` with the fake bank, transport, archive and clock.
import { flush, readFixture } from '@exile-workbench/config/testing';
import { parseJson, type Trade2LeaguesAnswer } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createFakeClock, type FakeClock } from '../testing/fake-clock.ts';
import type { TransportResponse } from '../bank/types.ts';
import { MEMO_FRESH_MS, createMemoCache, type MemoCache, type MemoRead } from './cache.ts';
import { tapeToResponse } from './fixtures/tape.ts';
import { leaguesPath } from './paths.ts';
import { sendOne, type SendDeps } from './send.ts';
import { createClientState } from './state.ts';
import {
  createFakeBank,
  createFakeTransport,
  createMemoryArchive,
  fakeSession,
  type FakeBank,
  type FakeTransport,
  type MemoryArchive,
  type TransportScript,
} from './testing.ts';
import type { CallInput } from './types.ts';

const R1 = 'packages/contracts/fixtures/trade2/r1.json';

const r1 = (): TransportResponse => {
  const raw = parseJson(readFixture(R1), z.unknown(), R1);
  if (!raw.ok) {
    throw new Error(`fixture ${R1} is not JSON`);
  }
  return tapeToResponse(raw.value);
};

type Harness = {
  readonly cache: MemoCache<'leagues', Trade2LeaguesAnswer>;
  readonly clock: FakeClock;
  readonly bank: FakeBank;
  readonly transport: FakeTransport;
  readonly archive: MemoryArchive;
  readonly answers: { next: 'r1' | 'network' | 'hold' };
  readonly release: () => void;
};

const harness = (): Harness => {
  const clock = createFakeClock({ wallMs: 1_800_000_000_000 });
  const bank = createFakeBank();
  const answers: Harness['answers'] = { next: 'r1' };
  const held: (() => void)[] = [];
  const script: TransportScript = async () => {
    if (answers.next === 'network') {
      return {
        ok: false,
        error: {
          kind: 'transport',
          cause: 'network',
          status: null,
          detail: 'TypeError',
          retryAfterMs: null,
        },
      };
    }
    if (answers.next === 'hold') {
      await new Promise<void>((resolve) => {
        held.push(resolve);
      });
    }
    return { ok: true, value: r1() };
  };
  const transport = createFakeTransport(script);
  const archive = createMemoryArchive();
  const state = createClientState({
    clock: clock.mono,
    archiveWritable: async () => Promise.resolve(true),
  });
  let seq = 0;
  const deps: SendDeps = {
    acquire: bank.acquire,
    observe: bank.observe,
    transport,
    session: fakeSession('abc123def456'),
    appendRecord: archive.append,
    state,
    clock: { mono: clock.mono, wall: clock.wall },
    rng: () => {
      seq += 1;
      return `rec-${String(seq)}`;
    },
    userAgent: 'ExileWorkbench/0.0.0 (contact: user@example.com)',
    log: { warn: () => undefined },
  };
  const read: MemoRead<'leagues', Trade2LeaguesAnswer> = async (kind, call) =>
    sendOne(deps, {
      kind,
      priority: call.priority,
      origin: call.origin,
      signal: call.signal,
      request: { method: 'GET', path: leaguesPath(), body: null },
      league: null,
      queryId: null,
      parentId: null,
      chunk: null,
      namesOwnAccount: false,
    });
  const cache = createMemoCache({ clock: clock.mono, read });
  const release = (): void => {
    for (const resolve of held.splice(0)) {
      resolve();
    }
  };
  return { cache, clock, bank, transport, archive, answers, release };
};

const call = (
  signal: AbortSignal = new AbortController().signal,
  priority: CallInput['priority'] = 'background',
): CallInput => ({ priority, origin: 'test', signal });

describe('cache', () => {
  it('r1.json lists 6 leagues with Forbidden Rites first, a call at 3599999 ms makes no grant and no request, a call at 3600000 ms makes one, a failed read returns the last good answer with lastError and ageMs 3600000, two concurrent calls share one request and one grant, and the record has league null', async () => {
    const h = harness();
    const first = await h.cache.get('leagues', call());
    expect(first.ok).toBe(true);
    if (!first.ok) {
      return;
    }
    expect(first.value.answer.result).toHaveLength(6);
    expect(first.value.answer.result[0]?.id).toBe('Forbidden Rites');
    expect(first.value).toMatchObject({ ageMs: 0, lastError: null });
    expect(first.archived).not.toBeNull();
    expect(h.transport.calls).toEqual([
      { method: 'GET', path: '/api/trade2/data/leagues', body: null },
    ]);
    expect(h.bank.requests.map((r) => r.family)).toEqual(['trade-data']);
    expect(h.archive.records).toHaveLength(1);
    expect(h.archive.records[0]).toMatchObject({ kind: 'leagues', league: null });

    h.clock.advance(MEMO_FRESH_MS - 1);
    const hit = await h.cache.get('leagues', call());
    expect(hit).toMatchObject({ ok: true, archived: null, value: { ageMs: 3_599_999 } });
    expect(h.bank.requests).toHaveLength(1);
    expect(h.transport.calls).toHaveLength(1);

    h.clock.advance(1);
    const reread = await h.cache.get('leagues', call());
    expect(reread).toMatchObject({ ok: true, value: { ageMs: 0, lastError: null } });
    expect(h.bank.requests).toHaveLength(2);
    expect(h.transport.calls).toHaveLength(2);

    h.clock.advance(MEMO_FRESH_MS);
    h.answers.next = 'network';
    const failed = await h.cache.get('leagues', call());
    expect(failed.ok).toBe(true);
    if (!failed.ok) {
      return;
    }
    expect(failed.value.ageMs).toBe(3_600_000);
    expect(failed.value.lastError).toMatchObject({ kind: 'transport', cause: 'network' });
    expect(failed.value.answer.result[0]?.id).toBe('Forbidden Rites');
    expect(h.transport.calls).toHaveLength(3);

    const fresh = harness();
    fresh.answers.next = 'hold';
    const a = fresh.cache.get('leagues', call());
    const b = fresh.cache.get('leagues', call());
    await flush(50);
    fresh.release();
    const [ra, rb] = await Promise.all([a, b]);
    expect(fresh.transport.calls).toHaveLength(1);
    expect(fresh.bank.requests).toHaveLength(1);
    expect(ra.ok && rb.ok).toBe(true);
    if (ra.ok && rb.ok) {
      expect(rb.value.answer).toBe(ra.value.answer);
    }
    expect(fresh.archive.records).toHaveLength(1);
    expect(fresh.archive.records[0]?.league).toBeNull();
  });

  it('a failed first read is the error, and the next call reads again at once', async () => {
    const h = harness();
    h.answers.next = 'network';
    const failed = await h.cache.get('leagues', call());
    expect(failed).toMatchObject({ ok: false, error: { cause: 'network' } });
    h.answers.next = 'r1';
    const next = await h.cache.get('leagues', call());
    expect(next.ok).toBe(true);
    expect(h.transport.calls).toHaveLength(2);
  });

  it('a caller that aborts stops waiting, the shared read goes on and fills the cache for the others', async () => {
    const h = harness();
    h.answers.next = 'hold';
    const leaving = new AbortController();
    const a = h.cache.get('leagues', call(leaving.signal));
    const b = h.cache.get('leagues', call());
    await flush(50);
    leaving.abort();
    expect(await a).toMatchObject({ ok: false, error: { cause: 'aborted' }, archived: null });
    h.release();
    expect(await b).toMatchObject({ ok: true, value: { ageMs: 0 } });
    expect(await h.cache.get('leagues', call())).toMatchObject({ ok: true, archived: null });
    expect(h.transport.calls).toHaveLength(1);
  });

  it('a call aborted before it starts asks no grant and sends nothing', async () => {
    const h = harness();
    const aborted = new AbortController();
    aborted.abort();
    expect(await h.cache.get('leagues', call(aborted.signal))).toMatchObject({
      ok: false,
      error: { kind: 'transport', cause: 'aborted' },
      archived: null,
    });
    await flush(50);
    expect(h.bank.requests).toHaveLength(0);
    expect(h.transport.calls).toHaveLength(0);
    expect(h.archive.attempts).toHaveLength(0);
  });

  it('when the last waiter aborts, the shared read is cancelled and archived as aborted', async () => {
    const h = harness();
    h.answers.next = 'hold';
    const first = new AbortController();
    const second = new AbortController();
    const a = h.cache.get('leagues', call(first.signal));
    const b = h.cache.get('leagues', call(second.signal));
    await flush(50);
    first.abort();
    await flush(50);
    expect(h.archive.attempts).toHaveLength(0);
    second.abort();
    expect(await a).toMatchObject({ ok: false, error: { cause: 'aborted' } });
    expect(await b).toMatchObject({ ok: false, error: { cause: 'aborted' } });
    await flush(50);
    expect(h.transport.calls).toHaveLength(1);
    expect(h.archive.records.map((r) => r.outcome)).toEqual(['aborted']);
  });

  it('when the only waiter aborts, the shared read stops at once and no record is appended after its aborted one', async () => {
    const h = harness();
    h.answers.next = 'hold';
    const only = new AbortController();
    const pending = h.cache.get('leagues', call(only.signal));
    await flush(50);
    only.abort();
    expect(await pending).toMatchObject({ ok: false, error: { cause: 'aborted' } });
    await flush(50);
    expect(h.archive.records.map((r) => r.outcome)).toEqual(['aborted']);
    // The transport answering late changes nothing: no further record, no cached answer.
    h.release();
    await flush(50);
    expect(h.archive.attempts).toHaveLength(1);
    expect(h.transport.calls).toHaveLength(1);
    h.answers.next = 'r1';
    expect(await h.cache.get('leagues', call())).toMatchObject({ ok: true, value: { ageMs: 0 } });
    expect(h.transport.calls).toHaveLength(2);
  });

  it('a click joining a background read starts its own read, a background joining a click read shares it', async () => {
    const h = harness();
    h.answers.next = 'hold';
    const background = h.cache.get('leagues', call());
    const click = h.cache.get('leagues', call(undefined, 'click'));
    const joiner = h.cache.get('leagues', call());
    await flush(50);
    h.release();
    await flush(50);
    h.release();
    const results = await Promise.all([background, click, joiner]);
    expect(results.every((r) => r.ok)).toBe(true);
    expect(h.bank.requests.map((r) => r.priority)).toEqual(['background', 'click']);
    expect(h.transport.calls).toHaveLength(2);
  });
});
