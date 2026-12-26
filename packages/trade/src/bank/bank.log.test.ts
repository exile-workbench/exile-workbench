// @layer unit. The bank decision log (R32): AC57 one line per decision with exactly the R32 fields plus `event`, through createBank.
import type { Family, Priority } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { flush } from '@exile-workbench/config/testing';
import { createFakeClock, type FakeClock } from '../testing/fake-clock.ts';
import { createFakeLog, type FakeLog, type FakeLogLine } from '../testing/fake-log.ts';
import { createBank, type BankPersistence, type CoreBank } from './bank.ts';
import type { BankRequest, Grant, TransportIdentity } from './types.ts';

const OWN: TransportIdentity = { id: 'own', account: null, exit: 'direct' } as const;

type Harness = { readonly clock: FakeClock; readonly bank: CoreBank; readonly log: FakeLog };

// The port, faked in the test (Task 20 is built apart): a save resolves at once, `load` may install a row.
const fakePersistence = (
  clock: FakeClock,
  opts: { readonly unread: boolean; readonly ceilingClosed: boolean },
): BankPersistence => ({
  load: async (access) => {
    if (opts.ceilingClosed) {
      access.install(OWN.id, {
        families: new Map(),
        history: null,
        backgroundSearchesMs: Array.from({ length: 8 }, () => clock.mono.now()),
        incidents: [],
        rejectedCopies: [],
      });
    }
    await Promise.resolve();
  },
  unread: () => opts.unread,
  settle: async () => {
    await Promise.resolve();
    return clock.mono.now();
  },
  saveOn: async () => {
    await Promise.resolve();
  },
  health: () => ({ consecutiveFailures: 0, lastStoredMs: null }),
  stop: () => undefined,
});

const makeBank = async (
  opts: { readonly unread?: boolean; readonly ceilingClosed?: boolean } = {},
): Promise<Harness> => {
  const clock = createFakeClock({ wallMs: 1_800_000_000_000 });
  const log = createFakeLog();
  const bank = await createBank({
    identities: [OWN],
    mono: clock.mono,
    wall: clock.wall,
    log,
    persistence: fakePersistence(clock, {
      unread: opts.unread ?? false,
      ceilingClosed: opts.ceilingClosed ?? false,
    }),
    backgroundEnabled: () => true,
  });
  return { clock, bank, log };
};

const request = (family: Family, priority: Priority): BankRequest => ({
  identity: OWN.id,
  family,
  priority,
  origin: 'test',
});

type Pending = { grant: Grant | null };

const start = (h: Harness, req: BankRequest): Pending => {
  const pending: Pending = { grant: null };
  h.bank.acquire(req, new AbortController().signal).then(
    (grant) => {
      pending.grant = grant;
    },
    (error: unknown) => {
      throw error;
    },
  );
  return pending;
};

// Runs one step and answers exactly the lines it added.
const step = async (h: Harness, act: () => void): Promise<readonly FakeLogLine[]> => {
  const from = h.log.lines.length;
  act();
  await flush();
  return h.log.lines.slice(from);
};

const acquire = async (h: Harness, req: BankRequest): Promise<readonly FakeLogLine[]> =>
  await step(h, () => {
    start(h, req);
  });

const answer = async (
  h: Harness,
  family: Family,
  reply: { readonly status: number; readonly headers: Readonly<Record<string, string>> },
): Promise<readonly FakeLogLine[]> =>
  await step(h, () => {
    h.bank.observe({
      identity: OWN.id,
      family,
      spender: 'own',
      origin: 'test',
      priority: 'click',
      ...reply,
    });
  });

const refusal = (req: BankRequest, reason: string, retryAfterMs: number): FakeLogLine => ({
  level: 'info',
  fields: { event: 'refusal', ...req, reason, retryAfterMs },
});

describe('bank log', () => {
  it('one grant, one refusal of each reason, one resync, one foreign burn, one 429, one restriction and one gate clamp each leave one line with exactly the R32 fields', async () => {
    const h = await makeBank();
    const click = request('search', 'click');
    const background = request('search', 'background');

    expect(await acquire(h, click)).toStrictEqual([
      {
        level: 'info',
        fields: {
          event: 'grant',
          identity: 'own',
          family: 'search',
          priority: 'click',
          origin: 'test',
        },
      },
    ]);

    // The 1:5000 seed is full until 5500: a background job would wait past 1500 ms (R15).
    expect(await acquire(h, background)).toStrictEqual([
      refusal(background, 'background-wait', 5500),
    ]);

    // A queued click, then a 429 asking 60 s: its deadline cannot be met, so it is evicted (R14).
    const queued = start(h, click);
    await flush();
    expect(queued.grant).toBeNull();
    expect(
      await answer(h, 'search', { status: 429, headers: { 'Retry-After': '60' } }),
    ).toStrictEqual([
      {
        level: 'warn',
        fields: {
          event: '429',
          identity: 'own',
          family: 'search',
          spender: 'own',
          gateMs: 60000,
          retryAfterMs: 60000,
          strikes: 1,
        },
      },
      refusal(click, 'evicted', 60000),
    ]);

    expect(await acquire(h, background)).toStrictEqual([refusal(background, 'gated', 60000)]);
    expect(await acquire(h, click)).toStrictEqual([refusal(click, 'wait-bound', 60000)]);

    expect(
      await answer(h, 'fetch', { status: 429, headers: { 'Retry-After': '999999' } }),
    ).toStrictEqual([
      {
        level: 'warn',
        fields: {
          event: 'gate-clamp',
          identity: 'own',
          family: 'fetch',
          appliedMs: 21600000,
          askedMs: 999999000,
        },
      },
      {
        level: 'warn',
        fields: {
          event: '429',
          identity: 'own',
          family: 'fetch',
          spender: 'own',
          gateMs: 21600000,
          retryAfterMs: 999999000,
          strikes: 1,
        },
      },
    ]);

    // Two used on a cold family: the seed goes, two windows come with 2 slots each, one foreign burn of 2.
    expect(
      await answer(h, 'exchange', {
        status: 200,
        headers: {
          'X-Rate-Limit-Rules': 'Account,Ip',
          'X-Rate-Limit-Account': '3:5:60',
          'X-Rate-Limit-Account-State': '2:5:0',
          'X-Rate-Limit-Ip': '7:15:60',
          'X-Rate-Limit-Ip-State': '2:15:0',
        },
      }),
    ).toStrictEqual([
      {
        level: 'info',
        fields: {
          event: 'resync',
          identity: 'own',
          family: 'exchange',
          destroyed: 1,
          created: 2,
          burned: 4,
        },
      },
      {
        level: 'info',
        fields: {
          event: 'foreign-spend',
          identity: 'own',
          family: 'exchange',
          requests: 2,
          perHour: 2,
          reserve: 2,
          burst: 2,
        },
      },
    ]);

    expect(
      await answer(h, 'trade-data', {
        status: 200,
        headers: {
          'X-Rate-Limit-Rules': 'Ip',
          'X-Rate-Limit-Ip': '12:4:60',
          'X-Rate-Limit-Ip-State': '0:4:120',
        },
      }),
    ).toStrictEqual([
      {
        level: 'info',
        fields: {
          event: 'resync',
          identity: 'own',
          family: 'trade-data',
          destroyed: 1,
          created: 1,
          burned: 0,
        },
      },
      {
        level: 'warn',
        fields: {
          event: 'restriction',
          identity: 'own',
          family: 'trade-data',
          gateMs: 120000,
          restrictionMs: 120000,
        },
      },
    ]);

    const cdn = request('cdn', 'background');
    const off = await step(h, () => {
      h.bank.setBackgroundEnabled({ enabled: false });
      start(h, cdn);
    });
    expect(off).toStrictEqual([refusal(cdn, 'background-off', 3600000)]);

    const history = request('history', 'click');
    expect(await acquire(h, history)).toStrictEqual([refusal(history, 'no-account', 3600000)]);

    // A stopped answer writes no line (R29, task 11 dispatch): a queued job released by stop, then a late acquire.
    const seeded = request('character-poe2', 'click');
    expect((await acquire(h, seeded)).map((l) => l.fields['event'])).toEqual(['grant']);
    const waiting = start(h, seeded);
    await flush();
    expect(waiting.grant).toBeNull();
    const stopping = await step(h, () => {
      h.bank.stop().then(
        () => undefined,
        (error: unknown) => {
          throw error;
        },
      );
    });
    expect(waiting.grant).toEqual({ kind: 'stopped' });
    expect(stopping).toStrictEqual([]);
    expect(await acquire(h, click)).toStrictEqual([]);

    const closed = await makeBank({ ceilingClosed: true });
    expect(await acquire(closed, background)).toStrictEqual([
      refusal(background, 'background-ceiling', 3600000),
    ]);

    const unread = await makeBank({ unread: true });
    expect(await acquire(unread, click)).toStrictEqual([refusal(click, 'snapshot-unread', 5000)]);
  });
});
