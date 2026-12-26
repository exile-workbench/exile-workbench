// @layer module. S12c R2-R4, R13 / AC3-AC5: the history call over fake bank, transport, archive and clock, the recorded history fixtures answering.
import { readFixture } from '@exile-workbench/config/testing';
import type { Priority, Result } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import type { BankRequest, Grant, TransportFailure, TransportResponse } from '../bank/types.ts';
import { createFakeClock } from '../testing/fake-clock.ts';
import { createHistory, type HistoryResult } from './history.ts';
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
} from './testing.ts';

const DIR = 'packages/contracts/fixtures/trade2/history';

type Sent = Result<TransportResponse, TransportFailure>;

const answer = (name: string, status = 200): Sent => ({
  ok: true,
  value: {
    status,
    headers: { 'content-type': 'application/json' },
    body: new TextEncoder().encode(readFixture(`${DIR}/${name}`)),
  },
});

type Harness = {
  readonly history: ReturnType<typeof createHistory>;
  readonly bank: FakeBank;
  readonly transport: FakeTransport;
  readonly archive: MemoryArchive;
  readonly order: string[];
};

const harness = (
  sent: Sent,
  grant?: (req: BankRequest, signal: AbortSignal) => Promise<Grant>,
): Harness => {
  const clock = createFakeClock({ wallMs: 1_800_000_000_000 });
  const order: string[] = [];
  const bank = createFakeBank(async (req, signal) => {
    order.push('acquire');
    return grant === undefined ? Promise.resolve({ kind: 'granted' }) : grant(req, signal);
  });
  const transport = createFakeTransport(async () => {
    order.push('send');
    return Promise.resolve(sent);
  });
  const archive = createMemoryArchive();
  let seq = 0;
  const deps: SendDeps = {
    acquire: bank.acquire,
    observe: (o) => {
      order.push('observe');
      bank.observe(o);
    },
    transport,
    session: fakeSession('abc123def456'),
    appendRecord: async (record, signal) => {
      order.push('archive');
      return archive.append(record, signal);
    },
    state: createClientState({
      clock: clock.mono,
      archiveWritable: async () => Promise.resolve(true),
    }),
    clock: { mono: clock.mono, wall: clock.wall },
    rng: () => {
      seq += 1;
      return `rec-${String(seq)}`;
    },
    userAgent: 'ExileWorkbench/0.0.0 (contact: user@example.com)',
    log: { warn: () => undefined },
  };
  return { history: createHistory(deps), bank, transport, archive, order };
};

const run = async (
  h: Harness,
  league = 'Fate of the Vaal',
  priority: Priority = 'background',
): Promise<HistoryResult> =>
  h.history({ league, priority, origin: 'sales-watch-poe2', signal: new AbortController().signal });

describe('history', () => {
  it('league Fate of the Vaal sends GET /api/trade2/history/Fate%20of%20the%20Vaal after one acquire of family history at priority background, followed by one observe', async () => {
    const h = harness(answer('poe2-empty.json'));
    const out = await run(h);
    expect(out.ok ? out.value.records : null).toEqual([]);
    expect(h.transport.calls.map((c) => [c.method, c.path])).toEqual([
      ['GET', '/api/trade2/history/Fate%20of%20the%20Vaal'],
    ]);
    expect(h.bank.requests.map((r) => [r.family, r.priority, r.origin])).toEqual([
      ['history', 'background', 'sales-watch-poe2'],
    ]);
    expect(h.bank.observed.map((o) => o.family)).toEqual(['history']);
    expect(h.order).toEqual(['acquire', 'send', 'observe', 'archive']);
  });

  it('a history send acquires family history at the call priority and observes family history once', async () => {
    const h = harness(answer('poe2-empty.json'));
    await run(h, 'Standard', 'click');
    expect(h.bank.requests.map((r) => [r.family, r.priority])).toEqual([['history', 'click']]);
    expect(h.bank.observed.map((o) => o.family)).toEqual(['history']);
  });

  it('missing-price answers Err shape naming result.1.price and the archive holds one trade2-history line with its body and outcome shape', async () => {
    const h = harness(answer('missing-price.json'));
    const out = await run(h);
    expect(out.ok ? null : out.error.kind).toBe('shape');
    expect(!out.ok && out.error.kind === 'shape' ? out.error.detail : '').toContain(
      'result.1.price',
    );
    expect(h.archive.records.map((r) => [r.kind, r.outcome, r.body])).toEqual([
      ['history', 'shape', readFixture(`${DIR}/missing-price.json`)],
    ]);
  });

  it('error-body at 401 answers a TradeError of class session and the archive holds its line', async () => {
    const h = harness(answer('error-body.json', 401));
    const out = await run(h);
    expect(out.ok ? null : out.error).toMatchObject({
      kind: 'trade-error',
      status: 401,
      code: 8,
      class: 'session',
    });
    expect(h.archive.records.map((r) => [r.kind, r.outcome])).toEqual([['history', 'trade-error']]);
  });

  it('a bank refusal answers Err refused with retryAfterMs and sends nothing, a network failure answers Err transport, and poe1-shape-synthetic answers Ok with 3 records and the line ref', async () => {
    const refused = harness(answer('poe2-empty.json'), async () =>
      Promise.resolve({ kind: 'refused', retryAfterMs: 3_600_000, reason: 'no-account' }),
    );
    const no = await run(refused);
    expect(no.ok ? null : no.error).toMatchObject({ kind: 'refused', retryAfterMs: 3_600_000 });
    expect(refused.transport.calls).toHaveLength(0);

    const network = harness({
      ok: false,
      error: {
        kind: 'transport',
        cause: 'network',
        status: null,
        detail: 'reset',
        retryAfterMs: null,
      },
    });
    const down = await run(network);
    expect(down.ok ? null : down.error).toMatchObject({ kind: 'transport', cause: 'network' });

    const h = harness(answer('poe1-shape-synthetic.json'));
    const out = await run(h);
    expect(out.ok ? out.value.records.map((r) => r.price) : null).toEqual([
      { amount: 3, currency: 'divine' },
      { amount: 2, currency: 'chaos' },
      { amount: 1, currency: 'no-such-currency' },
    ]);
    expect(out.ok ? out.value.archived : null).not.toBeNull();
    expect(h.archive.records).toHaveLength(1);
  });
});
