// @layer module. S27 R17 / AC9: the second candidate over the real bank, a stopped grant, and the chooser called once per fetch chunk.
import { readFixture } from '@exile-workbench/config/testing';
import { parseJson, PriceRunSchema } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { createBank, type CoreBank } from '../bank/bank.ts';
import { createBankPersistence } from '../bank/bank-persistence.ts';
import type {
  BankRequest,
  Grant,
  TransportIdentity,
  TransportRequest,
  TransportResponse,
} from '../bank/types.ts';
import { createFakeClock, type FakeClock } from '../testing/fake-clock.ts';
import { createFakeLog } from '../testing/fake-log.ts';
import { createFakeStore } from '../testing/fake-store.ts';
import type { TransportChooser } from './choose.ts';
import { createTrade2Client, type Trade2Client, type Trade2ClientDeps } from './create.ts';
import { fakeClientDeps } from './games.testing.ts';
import {
  createFakeBank,
  createFakeTransport,
  createMemoryArchive,
  type FakeTransport,
  type MemoryArchive,
} from './testing.ts';

const LEAGUE = 'Rise of the Abyssal';
const QUERY = 'q-choose';
const OWN: TransportIdentity = { id: 'own', account: 'home#1', exit: 'direct' } as const;
const A1: TransportIdentity = { id: 'a-1', account: 'x#1', exit: 'proxied' } as const;
const CEILING = 8;
const MINUTE_MS = 60_000;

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

const json = (body: unknown): TransportResponse => ({
  status: 200,
  headers: { 'content-type': 'application/json' },
  body: new TextEncoder().encode(JSON.stringify(body)),
});

const entryOf = (id: string): Readonly<Record<string, unknown>> => ({
  id,
  listing: {
    indexed: '2026-10-31T06:00:00Z',
    account: { name: 'Seller#0001' },
    price: { type: '~price', amount: 1, currency: 'exalted' },
  },
  item: { name: `Item ${id}` },
});

const answerOf = (req: TransportRequest): TransportResponse =>
  req.path.includes('/search/')
    ? json({ id: QUERY, result: ['id00'], total: 1 })
    : json({ result: (/fetch\/([^?]+)/u.exec(req.path)?.[1]?.split(',') ?? []).map(entryOf) });

const transportOf = (identity: TransportIdentity): FakeTransport =>
  createFakeTransport(async (req) => Promise.resolve({ ok: true, value: answerOf(req) }), identity);

const ids = (n: number): string[] =>
  Array.from({ length: n }, (_, i) => `id${String(i).padStart(2, '0')}`);

type Rig = {
  readonly client: Trade2Client;
  readonly home: FakeTransport;
  readonly local: FakeTransport;
  readonly archive: MemoryArchive;
  readonly asked: { count: number };
};

const rigOf = (
  clock: FakeClock,
  bank: Pick<Trade2ClientDeps, 'acquire' | 'observe'>,
  answer: TransportChooser,
): Rig => {
  const [home, local] = [transportOf(OWN), transportOf(A1)];
  const archive = createMemoryArchive();
  const asked = { count: 0 };
  const client = createTrade2Client({
    ...fakeClientDeps({ transport: home, bank: createFakeBank(), archive, clock }),
    ...bank,
    others: [local],
    choose: (request) => {
      asked.count += 1;
      return answer(request);
    },
  });
  return { client, home, local, archive, asked };
};

const realBank = async (clock: FakeClock): Promise<CoreBank> => {
  const parts = { mono: clock.mono, wall: clock.wall, log: createFakeLog() };
  const identities = [OWN, A1];
  const persistence = createBankPersistence({
    ...parts,
    store: createFakeStore({ clock }),
    identities,
  });
  return createBank({
    ...parts,
    identities,
    persistence,
    backgroundEnabled: () => true,
  });
};

const background = () =>
  ({
    priority: 'background',
    origin: 'worker',
    signal: new AbortController().signal,
    league: LEAGUE,
    body: bodyOf(),
  }) as const;

describe('second candidate', () => {
  it('a search whose a-1 grant is refused background-ceiling asks own once and records identity own, a stopped grant asks no second, and a 25-id fetch calls the chooser once per chunk', async () => {
    // The ninth background search of the hour: a-1's own ceiling is closed, own's is open.
    const clock = createFakeClock({ wallMs: 1_800_000_000_000 });
    const bank = await realBank(clock);
    const grants: string[] = [];
    const acquire: Trade2ClientDeps['acquire'] = async (req, signal, hooks) => {
      const grant = await bank.acquire(req, signal, hooks);
      grants.push(`${req.identity} ${grant.kind === 'refused' ? grant.reason : grant.kind}`);
      return grant;
    };
    const observe: Trade2ClientDeps['observe'] = (o) => {
      bank.observe(o);
    };
    const ceiling = rigOf(clock, { acquire, observe }, () => ['a-1', 'own']);
    for (let n = 0; n <= CEILING; n += 1) {
      const searched = ceiling.client.search(background());
      await clock.advanceSettled(MINUTE_MS);
      expect((await searched).ok, `search ${String(n)}`).toBe(true);
    }
    expect(grants.slice(0, CEILING)).toEqual(ids(CEILING).map(() => 'a-1 granted'));
    expect(grants.slice(CEILING)).toEqual(['a-1 background-ceiling', 'own granted']);
    expect(ceiling.local.calls).toHaveLength(CEILING);
    expect(ceiling.home.calls).toHaveLength(1);
    expect(ceiling.archive.records.at(-1)?.identity).toBe('own');
    expect(bank.statusOf('a-1')?.backgroundSearches.used).toBe(CEILING);
    expect(bank.statusOf('own')?.backgroundSearches.used).toBe(1);
    await bank.stop();

    const stopping = createFakeBank(async (): Promise<Grant> =>
      Promise.resolve({ kind: 'stopped' }),
    );
    const stopped = rigOf(clock, stopping, () => ['a-1', 'own']);
    const refusedAnswer = await stopped.client.search(background());
    expect(refusedAnswer).toMatchObject({ ok: false, error: { reason: 'stopped' } });
    expect(stopping.requests.map((r) => r.identity)).toEqual(['a-1']);
    expect(stopped.home.calls).toEqual([]);

    const granting = createFakeBank();
    const chunked = rigOf(clock, granting, () => ['a-1']);
    const fetched = await chunked.client.fetch({
      priority: 'click',
      origin: 'panel',
      signal: new AbortController().signal,
      league: LEAGUE,
      queryId: QUERY,
      ids: ids(25),
      parentId: null,
    });
    expect(fetched.ok).toBe(true);
    expect(chunked.asked.count).toBe(3);
    expect(chunked.local.calls).toHaveLength(3);
    expect(chunked.home.calls).toEqual([]);
  });

  it('a request aborted while its first grant is refused asks no second, and a refusal on both answers the second', async () => {
    const clock = createFakeClock({ wallMs: 1_800_000_000_000 });
    const refusal: Grant = { kind: 'refused', reason: 'gated', retryAfterMs: 5 } as const;
    const controller = new AbortController();
    const aborting = createFakeBank(async (): Promise<Grant> => {
      controller.abort();
      return Promise.resolve(refusal);
    });
    const aborted = rigOf(clock, aborting, () => ['a-1', 'own']);
    const answer = await aborted.client.search({ ...background(), signal: controller.signal });
    expect(answer.ok).toBe(false);
    expect(aborting.requests.map((r) => r.identity)).toEqual(['a-1']);

    const both = createFakeBank(async (req: BankRequest): Promise<Grant> =>
      Promise.resolve(
        req.identity === 'own'
          ? { kind: 'refused', reason: 'background-ceiling', retryAfterMs: 9 }
          : refusal,
      ),
    );
    const refused = rigOf(clock, both, () => ['a-1', 'own']);
    expect(await refused.client.search(background())).toMatchObject({
      ok: false,
      error: { kind: 'refused', detail: 'background-ceiling', retryAfterMs: 9 },
    });
    expect(both.requests.map((r) => r.identity)).toEqual(['a-1', 'own']);
    expect([...refused.home.calls, ...refused.local.calls]).toEqual([]);
  });
});
