// @layer unit. The own-shop body and search (S12a R4-R8, AC1, AC3) over a fake bank, transport and archive.
import { readFixture } from '@exile-workbench/config/testing';
import { CurrencyIdSchema, parseJson } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createFakeClock } from '../testing/fake-clock.ts';
import type { TransportResponse } from '../bank/types.ts';
import { createOwnShopSearch, ownShopBody } from './own-shop.ts';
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
import type { OwnShopPage, OwnShopSearchInput } from './types.ts';

const BODIES = 'packages/trade/src/client/fixtures/own-shop/bodies.json';
const LEAGUE = 'Forbidden Rites';

const CaseSchema = z.object({
  name: z.string(),
  account: z.string(),
  page: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('first') }),
    z.object({ kind: z.literal('after'), currency: z.string(), amount: z.number() }),
    z.object({ kind: z.literal('tail') }),
  ]),
  body: z.string(),
});
const BodiesSchema = z.looseObject({ cases: z.array(CaseSchema) });

const cases = (): readonly z.infer<typeof CaseSchema>[] => {
  const parsed = parseJson(readFixture(BODIES), BodiesSchema, BODIES);
  if (!parsed.ok) {
    throw new Error(`fixture ${BODIES} does not parse`);
  }
  return parsed.value.cases;
};

const pageOf = (page: z.infer<typeof CaseSchema>['page']): OwnShopPage =>
  page.kind === 'after'
    ? { kind: 'after', currency: CurrencyIdSchema.parse(page.currency), amount: page.amount }
    : page;

const searchAnswer = (): TransportResponse => ({
  status: 200,
  headers: { 'content-type': 'application/json' },
  body: new TextEncoder().encode('{"id":"Qa1","result":[],"total":0}'),
});

type Harness = {
  readonly search: ReturnType<typeof createOwnShopSearch>;
  readonly deps: SendDeps;
  readonly bank: FakeBank;
  readonly transport: FakeTransport;
  readonly archive: MemoryArchive;
};

const harness = (): Harness => {
  const clock = createFakeClock({ wallMs: 1_792_000_000_000 });
  const bank = createFakeBank();
  const transport = createFakeTransport(async () =>
    Promise.resolve({ ok: true, value: searchAnswer() }),
  );
  const archive = createMemoryArchive();
  let sequence = 0;
  const deps: SendDeps = {
    acquire: bank.acquire,
    observe: bank.observe,
    transport,
    session: fakeSession('abc123def456'),
    appendRecord: archive.append,
    state: createClientState({
      clock: clock.mono,
      archiveWritable: async () => Promise.resolve(false),
    }),
    clock: { mono: clock.mono, wall: clock.wall },
    rng: () => {
      sequence += 1;
      return `record-${String(sequence)}`;
    },
    userAgent: 'ExileWorkbench/0.0.0 (contact: user@example.com)',
    log: { warn: () => undefined },
  };
  return { search: createOwnShopSearch(deps), deps, bank, transport, archive };
};

const input = (account: string, page: OwnShopPage = { kind: 'first' }): OwnShopSearchInput => ({
  priority: 'background',
  origin: 'shop-watch-poe2',
  signal: new AbortController().signal,
  league: LEAGUE,
  account,
  page,
});

describe('own-shop body', () => {
  it('each case of own-shop/bodies.json, first, after at an integer, a decimal and a divine amount, and tail, reaches the fake transport as the case body byte for byte', async () => {
    const all = cases();
    expect(all.map((c) => c.page.kind)).toEqual(expect.arrayContaining(['first', 'after', 'tail']));
    for (const c of all) {
      const h = harness();
      expect(ownShopBody(c.account, pageOf(c.page)), c.name).toBe(c.body);
      const sent = await h.search(input(c.account, pageOf(c.page)));
      expect(sent.ok, c.name).toBe(true);
      expect(h.transport.calls[0]?.body, c.name).toBe(c.body);
      expect(sent.ok && sent.value.body, c.name).toBe(c.body);
    }
  });
});

describe('own-shop search', () => {
  it('account empty, 65 characters, holding U+0000 or with a trailing space returns Refused invalid-input naming account with zero grants', async () => {
    for (const account of ['', 'a'.repeat(65), 'Name\u0000#1', 'Name#1 ']) {
      const h = harness();
      const sent = await h.search(input(account));
      expect(sent.ok, JSON.stringify(account)).toBe(false);
      expect(!sent.ok && sent.error).toMatchObject({ kind: 'refused', reason: 'invalid-input' });
      expect(!sent.ok && sent.error.kind === 'refused' && sent.error.detail).toMatch(/^account: /);
      expect(h.bank.requests).toHaveLength(0);
      expect(h.transport.calls).toHaveLength(0);
    }
  });

  it('a valid call takes one search grant, appends one search record and an archive-down client refuses it as search does', async () => {
    const h = harness();
    const sent = await h.search(input('Placeholder#0001'));
    expect(sent.ok).toBe(true);
    expect(h.bank.requests).toHaveLength(1);
    expect(h.bank.requests[0]).toMatchObject({ family: 'search', priority: 'background' });
    expect(h.archive.records).toHaveLength(1);
    expect(h.archive.records[0]).toMatchObject({ kind: 'search', origin: 'shop-watch-poe2' });
    expect(h.transport.calls[0]?.path).toBe('/api/trade2/search/poe2/Forbidden%20Rites');

    // A failed append marks the archive down: the next background call is refused before any grant.
    h.archive.setMode('fail');
    await h.search(input('Placeholder#0001'));
    const grants = h.bank.requests.length;
    const refused = await h.search(input('Placeholder#0001'));
    expect(!refused.ok && refused.error).toMatchObject({ kind: 'refused', reason: 'archive-down' });
    expect(h.bank.requests).toHaveLength(grants);
  });
});
