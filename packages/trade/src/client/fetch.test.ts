// @layer unit. The fetch chunk scheduler (R13, R15, R16, R20) over fake bank, transport, archive and clock.
import { flush, readFixture } from '@exile-workbench/config/testing';
import {
  LeagueIdSchema,
  ListingIdSchema,
  parseJson,
  QueryIdSchema,
  type ListingId,
  type Result,
} from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createFakeClock } from '../testing/fake-clock.ts';
import type {
  BankRequest,
  Grant,
  TransportFailure,
  TransportRequest,
  TransportResponse,
} from '../bank/types.ts';
import { fetchChunks, type FetchChunksInput } from './fetch.ts';
import { tapeToResponse } from './fixtures/tape.ts';
import type { SendDeps } from './send.ts';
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

const SYNTHETIC = 'packages/trade/src/client/fixtures/synthetic/';
const FETCH_PREFIX = '/api/trade2/fetch/';

type Sent = Result<TransportResponse, TransportFailure>;

const tape = (name: string): TransportResponse => {
  const path = `${SYNTHETIC}${name}.json`;
  const raw = parseJson(readFixture(path), z.unknown(), path);
  if (!raw.ok) {
    throw new Error(`fixture ${path} is not JSON`);
  }
  return tapeToResponse(raw.value);
};

const listingIds = (count: number): ListingId[] =>
  Array.from({ length: count }, (_, n) => ListingIdSchema.parse(`id${String(n).padStart(4, '0')}`));

/** The ids a fetch request names, in path order. */
const idsOf = (req: TransportRequest): string[] =>
  (req.path.slice(FETCH_PREFIX.length).split('?')[0] ?? '').split(',');

/** A 200 answer listing every id the request names. */
const okAnswer = (req: TransportRequest): Sent => ({
  ok: true,
  value: {
    status: 200,
    headers: { 'content-type': 'application/json' },
    body: new TextEncoder().encode(
      JSON.stringify({ result: idsOf(req).map((id) => ({ id, listing: {}, item: {} })) }),
    ),
  },
});

type Held = { readonly req: TransportRequest; readonly answer: (sent: Sent) => void };

type Harness = {
  readonly deps: SendDeps;
  readonly bank: FakeBank;
  readonly transport: FakeTransport;
  readonly archive: MemoryArchive;
};

const harness = (
  script: TransportScript,
  grant?: (req: BankRequest, signal: AbortSignal) => Promise<Grant>,
): Harness => {
  const clock = createFakeClock({ wallMs: 1_800_000_000_000 });
  const bank = createFakeBank(grant);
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
  return { deps, bank, transport, archive };
};

const input = (ids: readonly ListingId[], signal?: AbortSignal): FetchChunksInput => ({
  priority: 'click',
  origin: 'test',
  signal: signal ?? new AbortController().signal,
  league: LeagueIdSchema.parse('Standard'),
  queryId: QueryIdSchema.parse('q1'),
  ids,
  parentId: 'search-rec',
});

/** Answers by chunk index (the position of the request's first id in `ids`, over 10). */
const byChunk =
  (ids: readonly ListingId[], answers: readonly ((() => Sent) | undefined)[]): TransportScript =>
  async (req) => {
    const first = idsOf(req)[0] ?? '';
    const index = Math.floor(ids.indexOf(ListingIdSchema.parse(first)) / 10);
    return Promise.resolve(answers[index]?.() ?? okAnswer(req));
  };

const okResponse = (response: TransportResponse) => (): Sent => ({ ok: true, value: response });

/** A grant that waits until its signal aborts, then answers `stopped`, as S2's bank does. */
const waitForAbort = async (signal: AbortSignal): Promise<Grant> =>
  new Promise((resolve) => {
    signal.addEventListener('abort', () => {
      resolve({ kind: 'stopped' });
    });
  });

/** A harness whose requests stay in flight until the test answers them. */
const holding = (): {
  readonly h: Harness;
  readonly held: Held[];
  readonly answerAll: () => void;
  readonly peak: { inFlight: number };
} => {
  const held: Held[] = [];
  const peak = { inFlight: 0 };
  const h = harness(
    async (req) =>
      new Promise<Sent>((resolve) => {
        held.push({ req, answer: resolve });
        peak.inFlight = Math.max(peak.inFlight, held.length);
      }),
  );
  const answerAll = (): void => {
    held.splice(0).forEach((x) => {
      x.answer(okAnswer(x.req));
    });
  };
  return { h, held, answerAll, peak };
};

describe('fetch', () => {
  it('61 ids with one duplicate are 6 chunks of 10, none before chunk 0 resolves, at most 5 in flight, 6 grants', async () => {
    const unique = listingIds(60);
    const ids = [...unique.slice(0, 30), ...unique.slice(5, 6), ...unique.slice(30)];
    expect(ids).toHaveLength(61);
    const { h, held, answerAll, peak } = holding();
    const call = fetchChunks(h.deps, input(ids));
    await flush(30);
    expect(held).toHaveLength(1);
    answerAll();
    await flush(30);
    expect(held).toHaveLength(5);
    while (held.length > 0) {
      const one = held.shift();
      one?.answer(okAnswer(one.req));
      await flush(30);
    }
    const result = await call;

    expect(peak.inFlight).toBe(5);
    expect(h.transport.calls.map((req) => idsOf(req).length)).toEqual([10, 10, 10, 10, 10, 10]);
    expect(h.transport.calls.flatMap(idsOf)).toEqual(unique);
    expect(h.bank.requests).toHaveLength(6);
    expect(result).toMatchObject({ ok: true, value: { complete: true, unasked: [], error: null } });
    expect(result.ok && result.value.listings.map((l) => l.id)).toEqual(unique);
    expect(h.archive.records.map((r) => [r.chunk, r.parentId])).toEqual([
      ...[0, 1, 2, 3, 4, 5].map((index) => [{ index, of: 6 }, 'search-rec']),
    ]);
    expect(result.archived).toEqual({ file: 'trade-test.jsonl', offset: 0, length: 1 });
  });

  it('91 ids are 10 chunks and never more than 5 in flight after chunk 0', async () => {
    const unique = listingIds(91);
    const { h, held, answerAll, peak } = holding();
    const call = fetchChunks(h.deps, input(unique));
    await flush(30);
    answerAll();
    await flush(30);
    expect(held).toHaveLength(5);
    while (held.length > 0) {
      const one = held.shift();
      one?.answer(okAnswer(one.req));
      await flush(30);
    }
    const result = await call;
    expect(peak.inFlight).toBe(5);
    expect(h.transport.calls).toHaveLength(10);
    expect(result).toMatchObject({ ok: true, value: { complete: true } });
  });

  it("a click's 20 ids are two chunks in flight at once, kept in id order though chunk 1 answers first", async () => {
    const ids = listingIds(20);
    const { h, held } = holding();
    const call = fetchChunks(h.deps, input(ids));
    await flush(30);
    expect(held).toHaveLength(2);
    held.toReversed().forEach((x) => {
      x.answer(okAnswer(x.req));
    });
    const result = await call;

    expect(h.bank.requests).toHaveLength(2);
    expect(h.transport.calls).toHaveLength(2);
    expect(result).toMatchObject({ ok: true, value: { complete: true, unasked: [], error: null } });
    expect(result.ok && result.value.listings.map((l) => l.id)).toEqual(ids);
  });

  it('20 ids of a background call still send chunk 1 only after chunk 0 answers', async () => {
    const ids = listingIds(20);
    const { h, held, answerAll } = holding();
    const call = fetchChunks(h.deps, { ...input(ids), priority: 'background' });
    await flush(30);
    expect(held).toHaveLength(1);
    answerAll();
    await flush(30);
    expect(held).toHaveLength(1);
    answerAll();
    expect(await call).toMatchObject({ ok: true, value: { complete: true } });
  });

  it("a 429 on chunk 0 of a click's two keeps chunk 1's paid page with the 429 as the error, and withdraws a chunk 1 still waiting at the bank", async () => {
    const ids = listingIds(20);
    const limited = byChunk(ids, [okResponse(tape('synthetic-429'))]);
    const paid = harness(limited);
    const both = await fetchChunks(paid.deps, input(ids));
    expect(both).toMatchObject({
      ok: true,
      value: { complete: false, error: { kind: 'trade-error', class: 'rate-limited' } },
    });
    expect(both.ok && both.value.listings.map((l) => l.id)).toEqual(ids.slice(10));
    expect(both.ok && both.value.unasked).toEqual(ids.slice(0, 10));

    const asked: AbortSignal[] = [];
    const waiting = harness(limited, async (_req, signal) => {
      asked.push(signal);
      return asked.length === 1 ? Promise.resolve({ kind: 'granted' }) : waitForAbort(signal);
    });
    expect(await fetchChunks(waiting.deps, input(ids))).toMatchObject({
      ok: false,
      error: { kind: 'trade-error', class: 'rate-limited' },
    });
    expect(waiting.transport.calls).toHaveLength(1);
    expect(asked[1]?.aborted).toBe(true);
  });

  it('an empty id list is an empty complete outcome with no grant', async () => {
    const h = harness(async (req) => Promise.resolve(okAnswer(req)));
    const result = await fetchChunks(h.deps, input([]));
    expect(result).toEqual({
      ok: true,
      value: {
        listings: [],
        missing: [],
        absent: 0,
        unasked: [],
        complete: true,
        error: null,
        warnings: [],
        archived: [],
      },
      archived: null,
    });
    expect(h.bank.requests).toHaveLength(0);
  });

  it('an empty 502 on chunk 1 of 3 is Ok incomplete with chunks 0 and 2, chunk 1 in unasked and an http error, and all chunks failing is Err with chunk 0s error', async () => {
    const ids = listingIds(25);
    const h = harness(byChunk(ids, [undefined, okResponse(tape('synthetic-empty-502'))]));
    const result = await fetchChunks(h.deps, input(ids));
    if (!result.ok) {
      throw new Error('expected Ok');
    }
    expect(result.value.complete).toBe(false);
    expect(result.value.listings.map((l) => l.id)).toEqual([...ids.slice(0, 10), ...ids.slice(20)]);
    expect(result.value.unasked).toEqual(ids.slice(10, 20));
    expect(result.value.error).toMatchObject({ kind: 'transport', cause: 'http', status: 502 });
    expect(result.value.archived.map((a) => a.index)).toEqual([
      ...Array.from({ length: 10 }, (_, i) => i),
      ...Array.from({ length: 5 }, (_, i) => i),
    ]);

    const all = harness(
      byChunk(ids, [
        okResponse(tape('synthetic-empty-502')),
        okResponse(tape('synthetic-result-x')),
        okResponse(tape('synthetic-result-x')),
      ]),
    );
    const failed = await fetchChunks(all.deps, input(ids));
    expect(failed).toMatchObject({
      ok: false,
      error: { kind: 'transport', cause: 'http', status: 502 },
    });
    expect(all.transport.calls).toHaveLength(3);
  });

  it('an abort with chunks 1 to 5 of 7 in flight keeps chunk 0, archives chunks 1 to 5 aborted, asks no grant for chunk 6 and lists chunks 1 to 6 in unasked, and a stopped grant on an aborted signal is aborted', async () => {
    const ids = listingIds(70);
    const controller = new AbortController();
    const { h, held, answerAll } = holding();
    const call = fetchChunks(h.deps, input(ids, controller.signal));
    await flush(30);
    answerAll();
    await flush(30);
    expect(held).toHaveLength(5);
    controller.abort();
    const result = await call;

    expect(h.bank.requests).toHaveLength(6);
    expect(h.archive.records.map((r) => [r.chunk?.index, r.outcome])).toEqual([
      [0, 'ok'],
      [1, 'aborted'],
      [2, 'aborted'],
      [3, 'aborted'],
      [4, 'aborted'],
      [5, 'aborted'],
    ]);
    expect(h.archive.records.slice(1).every((r) => r.status === null)).toBe(true);
    if (!result.ok) {
      throw new Error('expected Ok');
    }
    expect(result.value.listings.map((l) => l.id)).toEqual(ids.slice(0, 10));
    expect(result.value.unasked).toEqual(ids.slice(10));
    expect(result.value.complete).toBe(false);
    expect(result.value.error).toMatchObject({ kind: 'transport', cause: 'aborted' });

    const before = new AbortController();
    before.abort();
    const early = harness(async (req) => Promise.resolve(okAnswer(req)));
    expect(await fetchChunks(early.deps, input(ids, before.signal))).toMatchObject({
      ok: false,
      error: { kind: 'transport', cause: 'aborted' },
    });
    expect(early.bank.requests).toHaveLength(0);

    const waiting = new AbortController();
    const stopped = harness(
      async (req) => Promise.resolve(okAnswer(req)),
      async (_req, signal) => waitForAbort(signal),
    );
    const pending = fetchChunks(stopped.deps, input(ids, waiting.signal));
    await flush(30);
    waiting.abort();
    expect(await pending).toMatchObject({
      ok: false,
      error: { kind: 'transport', cause: 'aborted' },
    });
    expect(stopped.transport.calls).toHaveLength(0);
  });

  it('a 401, a 429 or a cf-mitigated 403 on chunk 0 of 3 is one grant, one transport call and Err', async () => {
    const ids = listingIds(25);
    const cases = [
      ['synthetic-401', { kind: 'trade-error', class: 'session' }],
      ['synthetic-429', { kind: 'trade-error', class: 'rate-limited' }],
      ['synthetic-cf-mitigated-403', { kind: 'transport', cause: 'challenge' }],
    ] as const;
    for (const [name, error] of cases) {
      const h = harness(byChunk(ids, [okResponse(tape(name))]));
      const result = await fetchChunks(h.deps, input(ids));
      expect(result).toMatchObject({ ok: false, error });
      expect(h.bank.requests).toHaveLength(1);
      expect(h.transport.calls).toHaveLength(1);
    }
  });

  it('a one-sender failure on chunk 0 returns it and asks no further grant', async () => {
    const ids = listingIds(25);
    const oneSender: TransportFailure = {
      kind: 'transport',
      cause: 'one-sender',
      status: null,
      detail: 'transport-not-ready',
      retryAfterMs: 5000,
    };
    const h = harness(byChunk(ids, [() => ({ ok: false, error: oneSender })]));
    const result = await fetchChunks(h.deps, input(ids));
    expect(result).toEqual({ ok: false, error: oneSender, archived: null });
    expect(h.bank.requests).toHaveLength(1);
    expect(h.archive.attempts).toHaveLength(0);
  });

  it('a 401 on chunk 2 of 7 aborts the waiting acquire of chunk 3 and puts chunks 3 to 6 in unasked', async () => {
    const ids = listingIds(70);
    const acquireSignals: AbortSignal[] = [];
    const h = harness(
      byChunk(ids, [undefined, undefined, okResponse(tape('synthetic-401'))]),
      async (_req, signal) => {
        acquireSignals.push(signal);
        // Chunks 0 to 2 are granted, chunk 3 onwards waits at the bank.
        return acquireSignals.length <= 3
          ? Promise.resolve({ kind: 'granted' })
          : waitForAbort(signal);
      },
    );
    const result = await fetchChunks(h.deps, input(ids));

    expect(acquireSignals[3]?.aborted).toBe(true);
    expect(h.bank.requests).toHaveLength(6);
    expect(h.transport.calls.map((req) => idsOf(req)[0])).toEqual([ids[0], ids[10], ids[20]]);
    if (!result.ok) {
      throw new Error('expected Ok');
    }
    expect(result.value.listings.map((l) => l.id)).toEqual(ids.slice(0, 20));
    expect(result.value.unasked).toEqual(ids.slice(20));
    expect(result.value.error).toMatchObject({ kind: 'trade-error', class: 'session' });
  });
});
