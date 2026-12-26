// @layer unit. The shop-watch peer (S12a R18, R26, R27, AC19, AC27, AC28): memory answers, the store only for listings.
import { LeagueIdSchema, type Result } from '@exile-workbench/contracts';
import type {
  RecordedPoll,
  ShopPollView,
  ShopWatchStore,
  StoreWriteError,
} from '@exile-workbench/store';
import { describe, expect, it } from 'vitest';
import { createShopWatchPeer } from './peer.ts';
import { createScriptedMarket, shopOf } from './scripted-market.ts';
import { createShopTick } from './shop-job.ts';

const ACCOUNT = 'Placeholder#0001';
const LEAGUE = LeagueIdSchema.parse('Rise of the Abyssal');
const T0 = 1_793_016_000_000;

const VIEW: ShopPollView = {
  id: 7,
  ts: T0,
  league: LEAGUE,
  account: ACCOUNT,
  total: 5,
  seen: 5,
  baseline: true,
  refusal: null,
  stamped: 0,
  added: 0,
} as const;

/** A store whose reads answer empty and count, and whose recordPoll waits for the test. */
const fakeStore = (): {
  readonly store: ShopWatchStore;
  readonly reads: () => number;
  readonly reached: Promise<void>;
  readonly commit: () => void;
} => {
  let reads = 0;
  const read = <T>(value: T): Result<T, never> => {
    reads += 1;
    return { ok: true, value };
  };
  let reach = (): void => undefined;
  const reached = new Promise<void>((resolve) => {
    reach = resolve;
  });
  let commit = (): void => undefined;
  const store: ShopWatchStore = {
    recordPoll: async () => {
      reach();
      return new Promise<Result<RecordedPoll, StoreWriteError>>((resolve) => {
        commit = () => {
          resolve({ ok: true, value: { pollId: 1, relisted: [] } });
        };
      });
    },
    newestPolls: () => read([]),
    listings: () => read([]),
    newestAsks: () => read(new Map()),
    judgeInputs: () => read({ baseline: null, lastObserved: null, collapse: null }),
  };
  return {
    store,
    reads: () => reads,
    reached,
    commit: () => {
      commit();
    },
  };
};

describe('shop-watch peer', () => {
  it('lastBaseline changes after recordPoll resolves and not before', async () => {
    const fake = fakeStore();
    const peer = createShopWatchPeer({ store: fake.store, account: () => null, initial: null });
    const tick = createShopTick({
      trade2: () => createScriptedMarket({ listings: shopOf(5, { account: ACCOUNT }) }),
      store: fake.store,
      ownAccounts: () => [ACCOUNT],
      league: () => LEAGUE,
      sleep: async () => Promise.resolve(),
      wallMs: () => T0,
      log: { info: () => undefined, warn: () => undefined },
      onCommitted: peer.committed,
    });
    const pending = tick(new AbortController().signal);
    await fake.reached;
    expect(peer.lastBaseline(LEAGUE)).toBeNull();
    expect(peer.account()).toBeNull();
    fake.commit();
    expect(await pending).toBe('changed');
    expect(peer.lastBaseline(LEAGUE)).toMatchObject({ id: 1, baseline: true, seen: 5 });
    expect(peer.account()).toBe(ACCOUNT);
  });

  it('lastBaseline and account answer with a read spy at 0', () => {
    const fake = fakeStore();
    const peer = createShopWatchPeer({ store: fake.store, account: () => ACCOUNT, initial: VIEW });
    expect(peer.lastBaseline(LEAGUE)).toEqual(VIEW);
    expect(peer.account()).toBe(ACCOUNT);
    expect(fake.reads()).toBe(0);
  });

  it('with no watched account listings answers an empty list and a store read error stays Err store.read', () => {
    const fake = fakeStore();
    const none = createShopWatchPeer({ store: fake.store, account: () => null, initial: null });
    expect(none.listings(LEAGUE, { gone: false })).toEqual({ ok: true, value: [] });
    expect(fake.reads()).toBe(0);

    const failing = createShopWatchPeer({
      store: {
        listings: () => ({ ok: false, error: { code: 'store.read', detail: 'disk I/O error' } }),
      },
      account: () => ACCOUNT,
      initial: null,
    });
    expect(failing.listings(LEAGUE, { gone: true })).toEqual({
      ok: false,
      error: { code: 'store.read', detail: 'disk I/O error' },
    });
  });
});
