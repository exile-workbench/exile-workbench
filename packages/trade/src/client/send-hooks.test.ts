// @layer unit. S21 R12, AC11: the client hands a call's onAdmitted and onGranted to acquire for a search and for each fetch chunk.
import { readFixture } from '@exile-workbench/config/testing';
import { parseJson, PriceRunSchema } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import type { AcquireHooks, BankRequest, Grant, TransportResponse } from '../bank/types.ts';
import { createFakeClock } from '../testing/fake-clock.ts';
import { createTrade2Client } from './create.ts';
import { createFakeTransport, createMemoryArchive, fakeSession } from './testing.ts';

const LEAGUE = 'Rise of the Abyssal';
const QUERY = 'q-hooks';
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

type Asked = { readonly family: BankRequest['family']; readonly hooks: AcquireHooks | undefined };

const clientWith = (asked: Asked[]) => {
  const clock = createFakeClock({ wallMs: 1_792_000_000_000 });
  const transport = createFakeTransport(async (req) =>
    Promise.resolve({
      ok: true,
      value: req.path.includes('/search/')
        ? json({ id: QUERY, result: ids(11), total: 11 })
        : json({
            result: (/fetch\/([^?]+)/u.exec(req.path)?.[1]?.split(',') ?? []).map(entry),
          }),
    }),
  );
  let sequence = 0;
  return createTrade2Client({
    acquire: async (req, _signal, hooks): Promise<Grant> => {
      asked.push({ family: req.family, hooks });
      return Promise.resolve({ kind: 'granted' });
    },
    observe: () => undefined,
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
};

/** One call's hooks, the same two functions on every acquire they reach. */
const hooksOf = () => ({ onAdmitted: (): void => undefined, onGranted: (): void => undefined });

const callOf = () =>
  ({ priority: 'click', origin: 'panel', signal: new AbortController().signal }) as const;

describe('client hooks', () => {
  it('a search hands its onAdmitted and onGranted to its one acquire', async () => {
    const asked: Asked[] = [];
    const hooks = hooksOf();

    const searched = await clientWith(asked).search({
      ...callOf(),
      league: LEAGUE,
      body: BODY,
      ...hooks,
    });

    expect(searched.ok).toBe(true);
    expect(asked.map((a) => a.family)).toEqual(['search']);
    expect(asked.map((a) => [a.hooks?.onAdmitted, a.hooks?.onGranted])).toEqual([
      [hooks.onAdmitted, hooks.onGranted],
    ]);
  });

  it('each chunk of an 11-id fetch hands its onAdmitted and onGranted to its own acquire', async () => {
    const asked: Asked[] = [];
    const hooks = hooksOf();

    const fetched = await clientWith(asked).fetch({
      ...callOf(),
      league: LEAGUE,
      queryId: QUERY,
      ids: ids(11),
      parentId: null,
      ...hooks,
    });

    expect(fetched.ok).toBe(true);
    expect(asked.map((a) => a.family)).toEqual(['fetch', 'fetch']);
    expect(asked.map((a) => [a.hooks?.onAdmitted, a.hooks?.onGranted])).toEqual([
      [hooks.onAdmitted, hooks.onGranted],
      [hooks.onAdmitted, hooks.onGranted],
    ]);
  });
});
