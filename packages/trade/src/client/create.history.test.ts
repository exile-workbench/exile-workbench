// @layer unit. The facade's history call (S12c R7): one send per call, and the leagues and trade-data caches stay unread.
import { describe, expect, it } from 'vitest';
import { createFakeClock } from '../testing/fake-clock.ts';
import { createTrade2Client } from './create.ts';
import {
  createFakeBank,
  createFakeTransport,
  createMemoryArchive,
  fakeSession,
} from './testing.ts';

const harness = (): {
  readonly client: ReturnType<typeof createTrade2Client>;
  readonly bank: ReturnType<typeof createFakeBank>;
  readonly transport: ReturnType<typeof createFakeTransport>;
} => {
  const clock = createFakeClock({ wallMs: 1_792_000_000_000 });
  const bank = createFakeBank();
  const archive = createMemoryArchive();
  const transport = createFakeTransport(async () =>
    Promise.resolve({
      ok: true,
      value: {
        status: 200,
        headers: { 'content-type': 'application/json' },
        body: new TextEncoder().encode('{"result":[]}'),
      },
    }),
  );
  let sequence = 0;
  const client = createTrade2Client({
    acquire: bank.acquire,
    observe: bank.observe,
    transport,
    session: fakeSession('abc123def456'),
    appendRecord: archive.append,
    archiveWritable: async () => Promise.resolve(true),
    clock: { mono: clock.mono, wall: clock.wall },
    rng: () => {
      sequence += 1;
      return `record-${String(sequence)}`;
    },
    userAgent: 'ExileWorkbench/0.0.0 (contact: user@example.com)',
    log: { warn: () => undefined },
  });
  return { client, bank, transport };
};

describe('trade2 client', () => {
  it('history is one sendOne per call and leaves the leagues and trade-data caches unread', async () => {
    const h = harness();
    const call = {
      priority: 'background',
      origin: 'sales-watch-poe2',
      signal: new AbortController().signal,
      league: 'Standard',
    } as const;
    await h.client.history(call);
    await h.client.history(call);
    expect(h.transport.calls.map((c) => c.path)).toEqual([
      '/api/trade2/history/Standard',
      '/api/trade2/history/Standard',
    ]);
    expect(h.bank.requests.map((r) => r.family)).toEqual(['history', 'history']);
    expect(h.client.status().sent).toMatchObject({ history: 2, leagues: 0, 'trade-data': 0 });
  });
});
