// The bank over the fake store, clock and log, as the persistence tests build it (R6, R12, R22, R24): exports WALL_START_MS, fetchHeaders, makeBank, request, acquireNow, advance. Test code only.
import type { Family, Priority } from '@exile-workbench/contracts';
import { flush } from '@exile-workbench/config/testing';
import { createBank, type BankPersistence, type CoreBank } from '../bank/bank.ts';
import { createBankPersistence } from '../bank/bank-persistence.ts';
import type { FamilyTable } from '../bank/families.ts';
import type { BankRequest, Grant, TransportIdentity } from '../bank/types.ts';
import { createFakeClock, type FakeClock } from './fake-clock.ts';
import { createFakeLog, type FakeLog } from './fake-log.ts';
import { createFakeStore, type FakeStore } from './fake-store.ts';

const OWN: TransportIdentity = { id: 'own', account: 'acc', exit: 'direct' } as const;
export const WALL_START_MS = 1_800_000_000_000;

// The trade2 fetch tier, recorded 10.10.2026 (spec Evidence, the trade2 notes).
export const fetchHeaders = (used: number): Readonly<Record<string, string>> => ({
  'X-Rate-Limit-Rules': 'Account,Ip',
  'X-Rate-Limit-Account': '6:4:10',
  'X-Rate-Limit-Account-State': `${String(used)}:4:0`,
  'X-Rate-Limit-Ip': '12:4:60,16:12:60,100:300:300,1000:10800:1800',
  'X-Rate-Limit-Ip-State': [4, 12, 300, 10800]
    .map((p) => `${String(used)}:${String(p)}:0`)
    .join(','),
});

export type Harness = {
  readonly clock: FakeClock;
  readonly store: FakeStore;
  readonly persistence: BankPersistence;
  readonly bank: CoreBank;
  readonly log: FakeLog;
};

/** One identity, background on, the old service not running; `script` sets the store's answers before the bank reads. */
export const makeBank = async (opts: {
  readonly clock?: FakeClock;
  readonly script?: (store: FakeStore) => void;
  /** Home alone when absent. */
  readonly identities?: readonly TransportIdentity[];
  /** S48 R23: the built-in families only when absent. */
  readonly families?: FamilyTable;
}): Promise<Harness> => {
  const identities = opts.identities ?? [OWN];
  const clock = opts.clock ?? createFakeClock({ wallMs: WALL_START_MS });
  const store = createFakeStore({ clock });
  opts.script?.(store);
  const log = createFakeLog();
  const persistence = createBankPersistence({
    store,
    mono: clock.mono,
    wall: clock.wall,
    log,
    identities,
  });
  const bank = await createBank({
    identities,
    mono: clock.mono,
    wall: clock.wall,
    log,
    persistence,
    backgroundEnabled: () => true,
    ...(opts.families === undefined ? {} : { families: opts.families }),
  });
  return { clock, store, persistence, bank, log };
};

export const request = (family: Family, priority: Priority = 'click'): BankRequest => ({
  identity: 'own',
  family,
  priority,
  origin: 'test',
});

/** Starts an acquire and answers its grant once it settles, null while it waits. */
export const acquireNow = async (
  h: Harness,
  req: BankRequest,
): Promise<{ grant: Grant | null }> => {
  const pending: { grant: Grant | null } = { grant: null };
  h.bank.acquire(req, new AbortController().signal).then(
    (grant) => {
      pending.grant = grant;
    },
    (error: unknown) => {
      throw new Error(`acquire rejected: ${String(error)}`, { cause: error });
    },
  );
  await flush();
  return pending;
};

export const advance = async (h: Harness, ms: number): Promise<void> => {
  h.clock.advance(ms);
  await flush();
};
