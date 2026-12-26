// @layer unit. S27 R11 / AC7: the bank's estimate equals the wait its own acquire then waits and changes no limiter, and statusOf answers one identity's status.
import type { Family, Priority } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { createFakeClock, type FakeClock } from '../testing/fake-clock.ts';
import { createFakeLog } from '../testing/fake-log.ts';
import {
  createBank,
  type BankPersistence,
  type BankStateAccess,
  type BankStateRead,
  type CoreBank,
} from './bank.ts';
import type { RestoredState } from './restore.ts';
import type { BankRequest, TransportIdentity } from './types.ts';

const OWN: TransportIdentity = { id: 'own', account: 'home#1', exit: 'direct' } as const;
const A1: TransportIdentity = { id: 'a-1', account: 'x#1', exit: 'proxied' } as const;
const NO_ACCOUNT: TransportIdentity = { id: 'a-3', account: null, exit: 'proxied' } as const;

type Rig = {
  readonly clock: FakeClock;
  readonly bank: CoreBank;
  readonly snapshot: () => BankStateRead;
};

// The state as the bank would save it: the persistence port's own read.
const makeBank = async (restored?: RestoredState): Promise<Rig> => {
  const clock = createFakeClock({ wallMs: 1_800_000_000_000 });
  const held: { access: BankStateAccess | null } = { access: null };
  const persistence: BankPersistence = {
    load: async (access) => {
      held.access = access;
      if (restored !== undefined) {
        access.install('a-1', restored);
      }
      await Promise.resolve();
    },
    unread: () => false,
    settle: async () => Promise.resolve(clock.mono.now()),
    saveOn: async () => Promise.resolve(),
    health: () => ({ consecutiveFailures: 0, lastStoredMs: null }),
    stop: () => undefined,
  };
  const bank = await createBank({
    identities: [OWN, A1, NO_ACCOUNT],
    mono: clock.mono,
    wall: clock.wall,
    log: createFakeLog(),
    persistence,
    backgroundEnabled: () => true,
  });
  const snapshot = (): BankStateRead => {
    if (held.access === null) {
      throw new Error('the bank never loaded');
    }
    return held.access.read();
  };
  return { clock, bank, snapshot };
};

const request = (identity: string, family: Family, priority: Priority): BankRequest => ({
  identity,
  family,
  priority,
  origin: 'test',
});

/** The acquire's answer and how long it waited, the clock advanced `ms` in all. */
const acquireOver = async (
  rig: Rig,
  req: BankRequest,
  ms: number,
): Promise<{ readonly kind: string; readonly waitedMs: number }> => {
  const startedMs = rig.clock.mono.now();
  const answer = rig.bank
    .acquire(req, new AbortController().signal)
    .then((grant) => ({ kind: grant.kind, waitedMs: rig.clock.mono.now() - startedMs }));
  await rig.clock.advanceSettled(ms);
  return await answer;
};

/** The cold seed's slot (1 per 5000 ms) with the desync pad. */
const SEED_STEP_MS = 5_500;
/** Under the background refusal bound (R15), so the next acquire waits instead of being refused. */
const LEFT_MS = 1_000;

/** Every identity's used slots per window of a family the status shows. */
const searchUsed = (rig: Rig, id: string): number | undefined =>
  rig.bank.statusOf(id)?.families.search?.windows[0]?.used;

describe('Bank estimate', () => {
  it('after two grants on a-1 the background search estimate equals the wait the next acquire waits within 1 ms of fake time, every limiter snapshot is equal before and after, an unknown id and history with no account answer null', async () => {
    const rig = await makeBank();
    const click = request('a-1', 'search', 'click');
    expect(await acquireOver(rig, click, 0)).toEqual({ kind: 'granted', waitedMs: 0 });
    expect(await acquireOver(rig, click, SEED_STEP_MS)).toEqual({
      kind: 'granted',
      waitedMs: SEED_STEP_MS,
    });
    await rig.clock.advanceSettled(SEED_STEP_MS - LEFT_MS);

    const before = rig.snapshot();
    const estimate = rig.bank.estimate('a-1', 'search', 'background');
    expect(rig.bank.estimate('a-1', 'fetch', 'click')).toBe(0);
    expect(rig.bank.estimate('a-1', 'history', 'click')).toBe(0);
    expect(rig.bank.estimate('own', 'search', 'background')).toBe(0);
    expect(rig.bank.estimate('a-9', 'search', 'background')).toBeNull();
    expect(rig.bank.estimate('a-3', 'history', 'click')).toBeNull();
    expect(rig.snapshot()).toEqual(before);
    expect(estimate).toBe(LEFT_MS);

    const next = await acquireOver(rig, request('a-1', 'search', 'background'), SEED_STEP_MS);
    expect(next.kind).toBe('granted');
    expect(Math.abs(next.waitedMs - LEFT_MS)).toBeLessThanOrEqual(1);
  });

  it('a restored gate of a family not used since start counts, with no limiter made for it', async () => {
    const rig = await makeBank({
      families: new Map([['exchange', { gateUntilMs: 4_000, windows: [], foreignBurns: [] }]]),
      history: null,
      backgroundSearchesMs: [],
      incidents: [],
      rejectedCopies: [],
    });
    expect(rig.bank.estimate('a-1', 'exchange', 'click')).toBe(4_000);
    expect(rig.bank.estimate('own', 'exchange', 'click')).toBe(0);
  });
});

describe('Bank statusOf', () => {
  it("statusOf a-1 answers a-1's families and ceiling, statusOf of an unknown id null, and status still answers the first identity", async () => {
    const rig = await makeBank();
    const granted = await acquireOver(rig, request('a-1', 'search', 'background'), 0);
    expect(granted.kind).toBe('granted');

    const a1 = rig.bank.statusOf('a-1');
    expect(a1?.identity).toBe('a-1');
    expect(a1?.backgroundSearches.used).toBe(1);
    expect(searchUsed(rig, 'a-1')).toBe(1);
    expect(rig.bank.statusOf('a-9')).toBeNull();
    expect(rig.bank.status()).toEqual(rig.bank.statusOf('own'));
    expect(rig.bank.status().identity).toBe('own');
    expect(rig.bank.status().backgroundSearches.used).toBe(0);
    expect(searchUsed(rig, 'own')).toBe(0);
  });
});
