// @layer unit. The facade's own-shop search (S12a R4, R7, AC2): search keeps the securable rule, ownShopSearch alone sends status any.
import { describe, expect, it } from 'vitest';
import { createFakeClock } from '../testing/fake-clock.ts';
import { createTrade2Client } from './create.ts';
import {
  createFakeBank,
  createFakeTransport,
  createMemoryArchive,
  fakeSession,
} from './testing.ts';

const LEAGUE = 'Forbidden Rites';

const harness = (): {
  readonly client: ReturnType<typeof createTrade2Client>;
  readonly bank: ReturnType<typeof createFakeBank>;
  readonly archive: ReturnType<typeof createMemoryArchive>;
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
        body: new TextEncoder().encode('{"id":"Qa1","result":[],"total":0}'),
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
  return { client, bank, archive };
};

describe('trade2 facade own shop', () => {
  it('search with status.option any refuses not-securable with zero grants, and ownShopSearch takes one search grant and appends one search record of origin shop-watch-poe2', async () => {
    const h = harness();
    const call = {
      priority: 'background',
      origin: 'shop-watch-poe2',
      signal: new AbortController().signal,
      league: LEAGUE,
    } as const;

    const searched = await h.client.search({
      ...call,
      body: '{"query":{"status":{"option":"any"}},"sort":{"price":"asc"}}',
    });
    expect(!searched.ok && searched.error).toMatchObject({
      kind: 'refused',
      reason: 'not-securable',
    });
    expect(h.bank.requests).toHaveLength(0);

    const own = await h.client.ownShopSearch({
      ...call,
      account: 'Placeholder#0001',
      page: { kind: 'first' },
    });
    expect(own.ok).toBe(true);
    expect(h.bank.requests).toHaveLength(1);
    expect(h.bank.requests[0]).toMatchObject({ family: 'search', origin: 'shop-watch-poe2' });
    expect(h.archive.records).toHaveLength(1);
    expect(h.archive.records[0]).toMatchObject({ kind: 'search', origin: 'shop-watch-poe2' });
    expect(h.archive.records[0]?.requestBody).toContain('"status":{"option":"any"}');
  });
});
