// @layer module. S3 R13, AC13a: a click's two chunks over the real bank. A stop answer of chunk 0 reaches chunk 1's waiting acquire before the bank releases it.
import { flush } from '@exile-workbench/config/testing';
import { LeagueIdSchema, ListingIdSchema, QueryIdSchema } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { createBankPersistence } from '../bank/bank-persistence.ts';
import { createBank } from '../bank/bank.ts';
import type { TransportIdentity, TransportRequest, TransportResponse } from '../bank/types.ts';
import { createFakeClock } from '../testing/fake-clock.ts';
import { createFakeLog } from '../testing/fake-log.ts';
import { createFakeStore } from '../testing/fake-store.ts';
import { fetchChunks } from './fetch.ts';
import { tapeAnswer } from './games.testing.ts';
import type { SendDeps } from './send.ts';
import { createClientState } from './state.ts';
import { createFakeTransport, createMemoryArchive, fakeSession } from './testing.ts';

const OWN: TransportIdentity = { id: 'own', account: 'home#1', exit: 'direct' } as const;
const OTHER: TransportIdentity = { id: 'a-1', account: 'other#1', exit: 'proxied' } as const;
const IDS = Array.from({ length: 20 }, (_, n) =>
  ListingIdSchema.parse(`id${String(n).padStart(4, '0')}`),
);

/** The fetch family's live windows (wiki trade2.md:137), so the answer replaces the bank's cold seed. */
const FETCH_HEADERS = {
  'x-rate-limit-rules': 'Account,Ip',
  'x-rate-limit-account': '6:4:10',
  'x-rate-limit-account-state': '1:4:0',
  'x-rate-limit-ip': '12:4:60',
  'x-rate-limit-ip-state': '1:4:0',
} as const;

const tape = (name: string): TransportResponse =>
  tapeAnswer(`packages/trade/src/client/fixtures/synthetic/${name}.json`);

/** The two chunks over a real bank whose archive write takes a while; answers how many requests reached a transport. */
const sentWhenFirstAnswers = async (
  first: TransportResponse,
  choose?: SendDeps['choose'],
): Promise<{ readonly sent: number; readonly result: Awaited<ReturnType<typeof fetchChunks>> }> => {
  const clock = createFakeClock({ monoMs: 0, wallMs: 1_800_000_000_000 });
  const log = createFakeLog();
  const identities = [OWN, OTHER];
  const times = { mono: clock.mono, wall: clock.wall, log, identities };
  const bank = await createBank({
    ...times,
    persistence: createBankPersistence({ ...times, store: createFakeStore({ clock }) }),
    backgroundEnabled: () => false,
  });
  const answer = async (req: TransportRequest) => {
    await flush(5);
    const isFirst = req.path.includes('id0000');
    return {
      ok: true,
      value: isFirst
        ? first
        : { status: 200, headers: {}, body: new TextEncoder().encode('{"result":[]}') },
    } as const;
  };
  const home = createFakeTransport(answer, OWN);
  const other = createFakeTransport(answer, OTHER);
  const archive = createMemoryArchive();
  const deps: SendDeps = {
    acquire: bank.acquire,
    observe: (o) => {
      bank.observe(o);
    },
    transport: home,
    others: [other],
    ...(choose === undefined ? {} : { choose }),
    session: fakeSession('abc123def456'),
    appendRecord: async (record, signal) => {
      await flush(50);
      return archive.append(record, signal);
    },
    state: createClientState({
      clock: clock.mono,
      archiveWritable: async () => Promise.resolve(true),
    }),
    clock: { mono: clock.mono, wall: clock.wall },
    rng: () => 'record',
    userAgent: 'ExileWorkbench/0.0.0 (contact: user@example.com)',
    log: { warn: () => undefined },
  };
  const result = await fetchChunks(deps, {
    priority: 'click',
    origin: 'test',
    signal: new AbortController().signal,
    league: LeagueIdSchema.parse('Standard'),
    queryId: QueryIdSchema.parse('q1'),
    ids: IDS,
    parentId: null,
  });
  await bank.stop();
  return { sent: home.calls.length + other.calls.length, result };
};

describe("a click's two chunks", () => {
  it('a 401 on chunk 0 whose headers would release chunk 1 from the cold seed sends no chunk 1', async () => {
    const refused = tape('synthetic-401');
    const { sent, result } = await sentWhenFirstAnswers({
      ...refused,
      headers: { ...refused.headers, ...FETCH_HEADERS },
    });
    expect(result).toMatchObject({ ok: false, error: { kind: 'trade-error', class: 'session' } });
    expect(sent).toBe(1);
  });

  it('a 429 on chunk 0 that evicts chunk 1 from another identity does not send it from home', async () => {
    const { sent, result } = await sentWhenFirstAnswers(tape('synthetic-429'), () => [
      OTHER.id,
      OWN.id,
    ]);
    expect(result).toMatchObject({
      ok: false,
      error: { kind: 'trade-error', class: 'rate-limited' },
    });
    expect(sent).toBe(1);
  });
});
