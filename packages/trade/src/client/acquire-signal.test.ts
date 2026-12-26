// @layer unit. S3 R16a (D-172a): a call's `acquireSignal` withdraws only an acquire still waiting at the bank, so
// nothing is sent and the call answers `aborted`; a request already granted is sent and answers.
import { flush, readFixture } from '@exile-workbench/config/testing';
import { parseJson, PriceRunSchema } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import type { BankRequest, Grant, TransportResponse } from '../bank/types.ts';
import { createFakeClock } from '../testing/fake-clock.ts';
import { createTrade2Client } from './create.ts';
import {
  createFakeBank,
  createFakeTransport,
  createMemoryArchive,
  fakeSession,
  type FakeBank,
} from './testing.ts';

const LEAGUE = 'Rise of the Abyssal';
const QUERY = 'q-acquire';

const bodyOf = (): string => {
  const run = parseJson(
    readFixture('packages/contracts/fixtures/price/run-ring.json'),
    PriceRunSchema,
    'PriceRun',
  );
  if (!run.ok || run.value.queryBody === null) {
    throw new Error('run-ring.json holds no queryBody');
  }
  return run.value.queryBody;
};
const BODY = bodyOf();

const json = (body: unknown): TransportResponse => ({
  status: 200,
  headers: { 'content-type': 'application/json' },
  body: new TextEncoder().encode(JSON.stringify(body)),
});

const ids = (n: number): string[] =>
  Array.from({ length: n }, (_, i) => `id${String(i).padStart(2, '0')}`);

const entry = (id: string): Readonly<Record<string, unknown>> => ({
  id,
  listing: {
    indexed: '2026-10-31T06:00:00Z',
    account: { name: 'Seller#0001' },
    price: { type: '~price', amount: 1, currency: 'exalted' },
  },
  item: { name: `Item ${id}` },
});

/** Grants the first `free` acquires and queues the rest: a queued one answers `stopped` on its signal's abort (S2 AC54). */
const queueingBank = (
  free: number,
): { readonly bank: FakeBank; readonly queued: Set<AbortSignal> } => {
  const queued = new Set<AbortSignal>();
  const asked = { n: 0 };
  const grant = async (_req: BankRequest, signal: AbortSignal): Promise<Grant> => {
    asked.n += 1;
    if (asked.n <= free) {
      return Promise.resolve({ kind: 'granted' });
    }
    return new Promise<Grant>((resolve) => {
      queued.add(signal);
      signal.addEventListener(
        'abort',
        () => {
          queued.delete(signal);
          resolve({ kind: 'stopped' });
        },
        { once: true },
      );
    });
  };
  return { bank: createFakeBank(grant), queued };
};

const clientOf = (bank: FakeBank) => {
  const clock = createFakeClock({ wallMs: 1_792_000_000_000 });
  const transport = createFakeTransport(async (req) =>
    Promise.resolve({
      ok: true,
      value: req.path.includes('/search/')
        ? json({ id: QUERY, result: ids(3), total: 3 })
        : json({
            result: (/fetch\/([^?]+)/u.exec(req.path)?.[1]?.split(',') ?? []).map(entry),
          }),
    }),
  );
  let sequence = 0;
  const client = createTrade2Client({
    acquire: bank.acquire,
    observe: bank.observe,
    transport,
    session: fakeSession('fixture-session-value-0123456789'),
    appendRecord: createMemoryArchive().append,
    archiveWritable: async () => Promise.resolve(true),
    clock: { mono: clock.mono, wall: clock.wall },
    rng: () => {
      sequence += 1;
      return `record-${String(sequence)}`;
    },
    userAgent: 'ExileWorkbench/0.0.0 (contact: user@example.com)',
    log: { warn: () => undefined },
  });
  return { client, transport };
};

describe('acquireSignal', () => {
  it('a fetch whose chunk 0 is withdrawn sends nothing and answers Ok with complete false, every id unasked and error null (R15, R16a)', async () => {
    const { bank, queued } = queueingBank(0);
    const { client, transport } = clientOf(bank);
    const gone = new AbortController();
    const answer = client.fetch({
      priority: 'click',
      origin: 'overlay',
      league: LEAGUE,
      queryId: QUERY,
      ids: ids(30),
      parentId: null,
      signal: new AbortController().signal,
      acquireSignal: gone.signal,
    });
    await flush(50);
    expect(queued.size).toBe(1);

    gone.abort();
    const out = await answer;

    expect(transport.calls).toHaveLength(0);
    expect(
      out.ok
        ? {
            complete: out.value.complete,
            unasked: out.value.unasked.length,
            listings: out.value.listings.length,
            error: out.value.error,
          }
        : out.error,
    ).toEqual({ complete: false, unasked: 30, listings: 0, error: null });
  });

  it('a search queued at the bank whose acquireSignal aborts is withdrawn: no transport call, the call answers transport aborted, the request signal untouched', async () => {
    const { bank, queued } = queueingBank(0);
    const { client, transport } = clientOf(bank);
    const stop = new AbortController();
    const gone = new AbortController();
    const answer = client.search({
      priority: 'click',
      origin: 'overlay',
      league: LEAGUE,
      body: BODY,
      signal: stop.signal,
      acquireSignal: gone.signal,
    });
    await flush(50);
    expect(queued.size).toBe(1);

    gone.abort();
    const out = await answer;

    expect(out.ok ? 'sent' : out.error).toMatchObject({ kind: 'transport', cause: 'aborted' });
    expect(transport.calls).toHaveLength(0);
    expect(queued.size).toBe(0);
    expect(stop.signal.aborted).toBe(false);
  });

  it('a search granted before its acquireSignal aborts is sent once and answers', async () => {
    const gone = new AbortController();
    const bank = createFakeBank(async () => {
      gone.abort();
      return Promise.resolve({ kind: 'granted' });
    });
    const { client, transport } = clientOf(bank);
    const out = await client.search({
      priority: 'click',
      origin: 'overlay',
      league: LEAGUE,
      body: BODY,
      signal: new AbortController().signal,
      acquireSignal: gone.signal,
    });

    expect(out.ok).toBe(true);
    expect(transport.calls).toHaveLength(1);
  });

  it('a fetch of 30 ids whose acquireSignal aborts while chunks 1 and 2 wait sends chunk 0 only and lists the rest unasked', async () => {
    const { bank, queued } = queueingBank(1);
    const { client, transport } = clientOf(bank);
    const gone = new AbortController();
    const answer = client.fetch({
      priority: 'click',
      origin: 'overlay',
      league: LEAGUE,
      queryId: QUERY,
      ids: ids(30),
      parentId: null,
      signal: new AbortController().signal,
      acquireSignal: gone.signal,
    });
    await flush(50);
    expect(queued.size).toBe(2);

    gone.abort();
    const out = await answer;

    expect(transport.calls).toHaveLength(1);
    expect(queued.size).toBe(0);
    expect(
      out.ok ? { complete: out.value.complete, unasked: out.value.unasked.length } : out.error,
    ).toEqual({ complete: false, unasked: 20 });
  });
});
