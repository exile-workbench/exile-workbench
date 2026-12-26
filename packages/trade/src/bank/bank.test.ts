// @layer unit. The bank core (R9, R20, R26, R29, R33): AC12 history per account, AC48 chunks, AC58 wall steps, AC60 one runtime.
import type { Family, Priority } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { flush } from '@exile-workbench/config/testing';
import { createFakeClock, type FakeClock } from '../testing/fake-clock.ts';
import { createFakeLog } from '../testing/fake-log.ts';
import {
  createBank,
  type BankPersistence,
  type BankStateAccess,
  type BankStateRead,
  type CoreBank,
  type SavePoint,
} from './bank.ts';
import { TRACE_IDS_KEPT_PER_FAMILY } from './constants.ts';
import type { BankRequest, Grant, TransportIdentity } from './types.ts';

const OWN: TransportIdentity = { id: 'own', account: null, exit: 'direct' } as const;

// The trade2 search tier, recorded 10.10.2026 (spec Evidence, the trade2 notes).
const searchHeaders = (used: number): Readonly<Record<string, string>> => ({
  'X-Rate-Limit-Rules': 'Account,Ip',
  'X-Rate-Limit-Account': '3:5:60',
  'X-Rate-Limit-Account-State': `${String(used)}:5:0`,
  'X-Rate-Limit-Ip': '8:10:60,15:60:120,60:300:1800,600:10800:3600',
  'X-Rate-Limit-Ip-State': [10, 60, 300, 10800]
    .map((p) => `${String(used)}:${String(p)}:0`)
    .join(','),
});

// The trade2 fetch tier, recorded 10.10.2026 (spec Evidence, the trade2 notes).
const fetchHeaders = (used: number): Readonly<Record<string, string>> => ({
  'X-Rate-Limit-Rules': 'Account,Ip',
  'X-Rate-Limit-Account': '6:4:10',
  'X-Rate-Limit-Account-State': `${String(used)}:4:0`,
  'X-Rate-Limit-Ip': '12:4:60,16:12:60,100:300:300,1000:10800:1800',
  'X-Rate-Limit-Ip-State': [4, 12, 300, 10800]
    .map((p) => `${String(used)}:${String(p)}:0`)
    .join(','),
});

type FakePersistence = BankPersistence & {
  readonly reads: readonly BankStateRead[];
  readonly points: readonly SavePoint[];
};

// The port, faked in the test: every settle and forced save reads the state as Task 20 would save it.
const fakePersistence = (clock: FakeClock): FakePersistence => {
  const reads: BankStateRead[] = [];
  const points: SavePoint[] = [];
  const held: { access: BankStateAccess | null } = { access: null };
  const snapshot = (): void => {
    if (held.access !== null) {
      reads.push(held.access.read());
    }
  };
  return {
    reads,
    points,
    load: async (access) => {
      held.access = access;
      await Promise.resolve();
    },
    unread: () => false,
    settle: async () => {
      snapshot();
      await Promise.resolve();
      return clock.mono.now();
    },
    saveOn: async (point) => {
      points.push(point);
      snapshot();
      await Promise.resolve();
    },
    health: () => ({ consecutiveFailures: 0, lastStoredMs: null }),
    stop: () => undefined,
  };
};

type Harness = {
  readonly clock: FakeClock;
  readonly bank: CoreBank;
  readonly persistence: FakePersistence;
  readonly log: ReturnType<typeof createFakeLog>;
};

const makeBank = async (opts: {
  readonly identities: readonly TransportIdentity[];
  readonly backgroundEnabled?: boolean;
}): Promise<Harness> => {
  const clock = createFakeClock({ wallMs: 1_800_000_000_000 });
  const persistence = fakePersistence(clock);
  const log = createFakeLog();
  const bank = await createBank({
    identities: opts.identities,
    mono: clock.mono,
    wall: clock.wall,
    log,
    persistence,
    backgroundEnabled: () => opts.backgroundEnabled ?? false,
  });
  return { clock, bank, persistence, log };
};

const request = (identity: string, family: Family, priority: Priority = 'click'): BankRequest => ({
  identity,
  family,
  priority,
  origin: 'test',
});

type Pending = { grant: Grant | null; at: number | null; error: string | null };

// Starts an acquire and notes its answer (or its rejection) and the monotonic instant it arrived.
const start = (h: Harness, req: BankRequest): Pending => {
  const pending: Pending = { grant: null, at: null, error: null };
  h.bank.acquire(req, new AbortController().signal).then(
    (grant) => {
      pending.grant = grant;
      pending.at = h.clock.mono.now();
    },
    (error: unknown) => {
      pending.error = String(error);
    },
  );
  return pending;
};

const acquireNow = async (h: Harness, req: BankRequest): Promise<Pending> => {
  const pending = start(h, req);
  await flush();
  return pending;
};

const advance = async (h: Harness, ms: number): Promise<void> => {
  h.clock.advance(ms);
  await flush();
};

describe('bank', () => {
  it("two identities sharing one account see each other's history grant, the history row is saved once for that account, 9 history background grants leave the search ceiling at 0 used and a null account is refused no-account", async () => {
    const a: TransportIdentity = { id: 'a', account: 'acc', exit: 'direct' };
    const b: TransportIdentity = { id: 'b', account: 'acc', exit: 'proxied' };
    const none: TransportIdentity = { id: 'c', account: null, exit: 'direct' };
    const h = await makeBank({ identities: [a, b, none], backgroundEnabled: true });

    const first = await acquireNow(h, request('a', 'history'));
    expect(first.grant).toEqual({ kind: 'granted' });

    // B spends A's limiter: the 1:5000 seed is full, so B waits for A's release at 0 + 5000 + 500.
    const second = start(h, request('b', 'history'));
    await advance(h, 5499);
    expect(second.grant).toBeNull();
    await advance(h, 1);
    expect(second.grant).toEqual({ kind: 'granted' });
    expect(second.at).toBe(5500);

    const saved = h.persistence.reads.at(-1);
    expect([...(saved?.histories.keys() ?? [])]).toEqual(['acc']);
    // B's pass saves its held slot at the latest resolution: 5500 + 500 bound + 5000 period + 500 pad.
    expect(saved?.histories.get('acc')?.windows[0]?.releasesMs).toEqual([5500, 11500]);
    expect(saved?.identities.get('a')?.families.has('history')).toBe(false);
    expect(saved?.identities.get('b')?.history?.account).toBe('acc');
    expect(saved?.identities.get('c')?.history).toBeNull();

    // 9 history background grants, one per 6000 ms so each estimate is 0: the search ceiling stays at 0.
    for (let n = 0; n < 9; n += 1) {
      await advance(h, 6000);
      expect((await acquireNow(h, request('a', 'history', 'background'))).grant).toEqual({
        kind: 'granted',
      });
    }
    expect(h.bank.status().backgroundSearches.used).toBe(0);
    // Positive control: one background search does count.
    expect((await acquireNow(h, request('a', 'search', 'background'))).grant).toEqual({
      kind: 'granted',
    });
    expect(h.bank.status().backgroundSearches.used).toBe(1);

    const refused = await acquireNow(h, request('c', 'history'));
    expect(refused.grant).toEqual({ kind: 'refused', reason: 'no-account', retryAfterMs: 3600000 });
    expect(h.log.lines.at(-1)?.fields).toEqual({
      event: 'refusal',
      identity: 'c',
      family: 'history',
      priority: 'click',
      origin: 'test',
      reason: 'no-account',
      retryAfterMs: 3600000,
    });
  });

  it('grants observed outside keep at most TRACE_IDS_KEPT_PER_FAMILY trace ids, so an own 429 after 40 of them takes a kept id', async () => {
    const h = await makeBank({ identities: [OWN] });
    // The outside answer that teaches the fetch tier mints bank-1.
    h.bank.observe(
      {
        identity: 'own',
        family: 'fetch',
        spender: 'outside',
        status: 200,
        headers: fetchHeaders(0),
      },
      { origin: 'route' },
    );
    for (let n = 0; n < 40; n += 1) {
      expect((await acquireNow(h, request('own', 'fetch'))).grant).toEqual({ kind: 'granted' });
      h.clock.advance(1000);
      await flush();
    }
    h.bank.observe({
      identity: 'own',
      family: 'fetch',
      spender: 'own',
      origin: 'test',
      priority: 'click',
      status: 429,
      headers: {},
    });
    // Grants minted bank-2 to bank-41: the oldest kept id is the 32nd from the newest.
    expect(h.bank.status().incidents[0]?.traceId).toBe(
      `bank-${String(41 - TRACE_IDS_KEPT_PER_FAMILY + 1)}`,
    );
  });

  it("a 3-chunk caller sequence records 3 acquires and chunk 0's observe before the second acquire", async () => {
    const h = await makeBank({ identities: [OWN] });
    const grants: (Grant | null)[] = [];
    for (let chunk = 0; chunk < 3; chunk += 1) {
      const pending = await acquireNow(h, request('own', 'fetch'));
      grants.push(pending.grant);
      h.bank.observe({
        identity: 'own',
        family: 'fetch',
        spender: 'own',
        origin: 'test',
        priority: 'click',
        status: 200,
        headers: fetchHeaders(chunk + 1),
      });
    }
    // Chunk 0's headers replaced the 1:5000 seed, so chunks 1 and 2 are granted at once, not 5500 ms later.
    expect(grants).toEqual([{ kind: 'granted' }, { kind: 'granted' }, { kind: 'granted' }]);
    expect(h.clock.mono.now()).toBe(0);
    expect(h.bank.status().families.fetch?.windows.map((w) => w.max)).toEqual([
      6, 12, 16, 100, 1000,
    ]);
  });

  it('a wall clock step of 2 h forward or back with the monotonic clock steady moves no window, gate, deadline or wait', async () => {
    const run = async (steps: { readonly forwardMs: number; readonly backMs: number }) => {
      const h = await makeBank({ identities: [OWN] });
      await acquireNow(h, request('own', 'search'));
      // A bare 429 right after the grant on the full cold seed: the tier term, a 5000 ms gate (R12).
      h.bank.observe({
        identity: 'own',
        family: 'search',
        spender: 'own',
        origin: 'test',
        priority: 'click',
        status: 429,
        headers: {},
      });
      h.clock.stepWall(steps.forwardMs);
      const gated = h.bank.status().families.search;
      const queued = start(h, request('own', 'search'));
      await advance(h, 1000);
      h.clock.stepWall(-steps.backMs);
      const later = h.bank.status().families.search;
      for (let ms = 1000; ms < 30000 && queued.grant === null; ms += 100) {
        await advance(h, 100);
      }
      return { gated, later, grant: queued.grant, at: queued.at };
    };
    const steady = await run({ forwardMs: 0, backMs: 0 });
    const stepped = await run({ forwardMs: 7_200_000, backMs: 14_400_000 });
    expect(steady.gated?.gatedMs).toBe(5000);
    expect(steady.grant).toEqual({ kind: 'granted' });
    expect(steady.at).toBe(5500);
    expect(stepped).toEqual(steady);
  });

  it("one bank instance serving two acquire, send, observe rounds shows the first round's releases to the second", async () => {
    const h = await makeBank({ identities: [OWN] });
    const round = async (used: number) => {
      const pending = await acquireNow(h, request('own', 'search'));
      // The send: the server counted `used` requests on every window, ours included.
      const result = h.bank.observe({
        identity: 'own',
        family: 'search',
        spender: 'own',
        origin: 'test',
        priority: 'click',
        status: 200,
        headers: searchHeaders(used),
      });
      return { grant: pending.grant, result };
    };
    const first = await round(1);
    await advance(h, 1000);
    const second = await round(2);
    expect(first.grant).toEqual({ kind: 'granted' });
    expect(second.grant).toEqual({ kind: 'granted' });
    // The second answer's count of 2 is the first round's release plus its own grant: nothing burned.
    expect(second.result).toEqual({ observed: true, burned: 0 });
    expect(h.bank.status().families.search?.windows.map((w) => w.used)).toEqual([2, 2, 2, 2, 2]);
  });
});
