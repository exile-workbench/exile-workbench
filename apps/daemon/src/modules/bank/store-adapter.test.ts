// @layer unit. The bank's store adapter over meta (S2 R22, R24): the four key spellings, durable vs coalesced writes, a read error kept as an error.
import type { Result } from '@exile-workbench/contracts';
import type { StoreReadError } from '@exile-workbench/store';
import {
  createBank,
  createBankPersistence,
  type BankLog,
  type MonotonicClock,
  type TransportIdentity,
} from '@exile-workbench/trade';
import { describe, expect, it } from 'vitest';
import { createBankStoreAdapter } from './store-adapter.ts';

type MetaCall = { readonly how: 'get' | 'put' | 'putDurable'; readonly key: string };

/** A meta over a map: `failGet` keys answer a read error, every call is recorded in order. */
const fakeMeta = (
  rows: Readonly<Record<string, string>>,
  failGet: readonly string[] = [],
): {
  readonly meta: {
    get: (key: string) => Result<string | null, StoreReadError>;
    put: (key: string, value: string) => void;
    putDurable: (key: string, value: string) => Promise<void>;
  };
  readonly calls: MetaCall[];
} => {
  const calls: MetaCall[] = [];
  return {
    calls,
    meta: {
      get: (key) => {
        calls.push({ how: 'get', key });
        return failGet.includes(key)
          ? { ok: false, error: { code: 'store.read', detail: 'disk I/O error' } }
          : { ok: true, value: rows[key] ?? null };
      },
      put: (key) => {
        calls.push({ how: 'put', key });
      },
      putDurable: async (key) => {
        calls.push({ how: 'putDurable', key });
        await Promise.resolve();
      },
    },
  };
};

const quietLog = { info: () => undefined, warn: () => undefined } as const satisfies BankLog;
const stillClock = {
  now: () => 0,
  setTimer: () => () => undefined,
} as const satisfies MonotonicClock;

const own = { id: 'own', account: 'acc-1', exit: 'direct' } as const satisfies TransportIdentity;
const proxy = {
  id: 'proxy-1',
  account: 'acc-1',
  exit: 'proxied',
} as const satisfies TransportIdentity;

describe('store adapter', () => {
  it('snapshot and history rows go through meta.putDurable and incidents through meta.put under bank_snapshot, bank_history, bank_incidents and bank_snapshot_rejected keys', async () => {
    const { meta, calls } = fakeMeta({
      'bank_snapshot:own': '{"v":1}',
      'bank_history:acc-1': '{"v":1,"h":1}',
    });
    const port = createBankStoreAdapter(meta, [own, proxy]);

    // Reads: each identity's snapshot and incidents, the shared account's history once.
    expect(port.readRows()).toEqual({
      ok: true,
      value: {
        snapshots: { own: '{"v":1}', 'proxy-1': null },
        histories: { 'acc-1': '{"v":1,"h":1}' },
        incidents: { own: null, 'proxy-1': null },
      },
    });
    expect(calls.map((c) => c.key)).toEqual([
      'bank_snapshot:own',
      'bank_incidents:own',
      'bank_history:acc-1',
      'bank_snapshot:proxy-1',
      'bank_incidents:proxy-1',
    ]);

    // Writes: snapshot, history and rejected rows durable, incidents coalesced.
    calls.length = 0;
    await port.putDurable({ kind: 'snapshot', id: 'own' }, '{}');
    await port.putDurable({ kind: 'history', id: 'acc-1' }, '{}');
    await port.putDurable({ kind: 'rejected', id: 'own' }, '{}');
    port.put({ kind: 'incidents', id: 'own' }, '[]');
    expect(calls).toEqual([
      { how: 'putDurable', key: 'bank_snapshot:own' },
      { how: 'putDurable', key: 'bank_history:acc-1' },
      { how: 'putDurable', key: 'bank_snapshot_rejected:own' },
      { how: 'put', key: 'bank_incidents:own' },
    ]);

    // A rejection reaches the caller unchanged.
    const rejection = new Error('store.write: busy');
    const failing = createBankStoreAdapter(
      {
        ...meta,
        putDurable: async () => {
          await Promise.resolve();
          throw rejection;
        },
      },
      [own],
    );
    await expect(failing.putDurable({ kind: 'snapshot', id: 'own' }, '{}')).rejects.toBe(rejection);

    // Through the bank: a granted click saves the identity's row durably under bank_snapshot:own.
    const live = fakeMeta({});
    const identities = [{ id: 'own', account: null, exit: 'direct' } as const];
    const store = createBankStoreAdapter(live.meta, identities);
    const wall = { now: () => 1_800_000_000_000 };
    const persistence = createBankPersistence({
      store,
      mono: stillClock,
      wall,
      log: quietLog,
      identities,
    });
    const bank = await createBank({
      identities,
      mono: stillClock,
      wall,
      log: quietLog,
      persistence,
      backgroundEnabled: () => false,
    });
    live.calls.length = 0;
    const grant = await bank.acquire(
      { identity: 'own', family: 'search', priority: 'click', origin: 'test' },
      new AbortController().signal,
    );
    expect(grant).toEqual({ kind: 'granted' });
    expect(live.calls.filter((c) => c.how === 'putDurable')).toEqual([
      { how: 'putDurable', key: 'bank_snapshot:own' },
    ]);
    expect(live.calls.filter((c) => c.how === 'put').map((c) => c.key)).toEqual([
      'bank_incidents:own',
    ]);
    await bank.stop();
  });

  it('a meta.get error is reported as unread and never as an absent row', async () => {
    const { meta } = fakeMeta({}, ['bank_incidents:own']);
    const identities = [{ id: 'own', account: null, exit: 'direct' } as const];
    const store = createBankStoreAdapter(meta, identities);

    expect(store.readRows()).toEqual({
      ok: false,
      error: { code: 'store.read', detail: 'disk I/O error' },
    });

    // The bank over it refuses every acquire snapshot-unread and saves nothing.
    const writes = fakeMeta({}, ['bank_incidents:own']);
    const wall = { now: () => 1_800_000_000_000 };
    const persistence = createBankPersistence({
      store: createBankStoreAdapter(writes.meta, identities),
      mono: stillClock,
      wall,
      log: quietLog,
      identities,
    });
    const bank = await createBank({
      identities,
      mono: stillClock,
      wall,
      log: quietLog,
      persistence,
      backgroundEnabled: () => false,
    });
    const grant = await bank.acquire(
      { identity: 'own', family: 'search', priority: 'click', origin: 'test' },
      new AbortController().signal,
    );
    expect(grant).toEqual({ kind: 'refused', reason: 'snapshot-unread', retryAfterMs: 5000 });
    expect(writes.calls.filter((c) => c.how !== 'get')).toEqual([]);
    await bank.stop();
    expect(writes.calls.filter((c) => c.how !== 'get')).toEqual([]);
  });
});
