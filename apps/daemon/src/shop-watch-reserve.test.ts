// @layer module. S2 R34 / AC69: the registered shop-watch over the registered bank module keeps one background search of the default identity for its enabled jobs.
import { LeagueIdSchema } from '@exile-workbench/contracts';
import { createTestStore, type TestStore } from '@exile-workbench/store/testing';
import type { TradeTransport } from '@exile-workbench/trade';
import { createJob } from '@exile-workbench/workers';
import { afterEach, describe, expect, it } from 'vitest';
import type { BaseContext, Peers } from './define-module.ts';
import { migrationFolders } from './migration-folders.ts';
import { basePeers, testModuleContext } from './module-context.testing.ts';
import { bankModule } from './modules/bank/index.ts';
import { shopWatchModule } from './modules/shop-watch/index.ts';

const unused = (): never => {
  throw new Error('not used');
};

const transport = (id: string): TradeTransport => ({
  identity: { id, account: null, exit: id === 'own' ? 'direct' : 'proxied' },
  send: unused,
});

type Rig = {
  readonly peers: Peers;
  /** One background search of `origin`, past every search window since the last one. */
  readonly search: (origin: string, identity?: string) => Promise<string>;
};

const boot = async (
  opened: TestStore[],
  o: {
    readonly settings: unknown;
    readonly poe1Store?: boolean;
    readonly ownAccounts?: readonly string[];
    readonly noLeague?: boolean;
  },
): Promise<Rig> => {
  const stores = {
    poe1: createTestStore({ folders: migrationFolders() }),
    poe2: createTestStore({ folders: migrationFolders() }),
  };
  opened.push(stores.poe1, stores.poe2);
  const time = { monoMs: 0 };
  const base = testModuleContext('bank');
  const bankParts: Partial<BaseContext> = {
    clock: { ...base.clock, monoMs: () => time.monoMs },
    store: {
      ...base.store,
      meta: {
        get: () => ({ ok: true, value: null }),
        put: () => undefined,
        putDurable: async () => Promise.resolve(),
      },
    },
    trade: {
      ...base.trade,
      transports: [transport('own'), transport('a-1')],
    },
  };
  const bank = await bankModule.start(testModuleContext('bank', bankParts), {
    background: { enabled: true },
  });
  const peers: Peers = { ...basePeers(), ...bank.provides };
  const league = o.noLeague === true ? null : LeagueIdSchema.parse('Mercenaries');
  await shopWatchModule.start(
    testModuleContext('shop-watch', {
      store: stores.poe2.store,
      storeFor: (game) =>
        game === 'poe1' && o.poe1Store === false
          ? { ok: false, error: { code: 'store.unavailable', game } }
          : { ok: true, value: stores[game].store },
      poe2League: () => league,
      leagueOf: () => league,
      ownAccounts: () => o.ownAccounts ?? ['Placeholder#0001'],
      peers,
      jobs: {
        define: (spec) => {
          if (spec.kind === 'child') {
            throw new Error('shop-watch defines no child job');
          }
          const engine = createJob(spec, {
            clock: { now: () => 0, setTimer: () => () => undefined },
            wallMs: () => 0,
            rng: () => 0.5,
          });
          return { ...engine, stop: async () => Promise.resolve() };
        },
        state: { get: unused, put: unused },
      },
    }),
    o.settings,
  );
  const search = async (origin: string, identity = 'own'): Promise<string> => {
    time.monoMs += 6_000;
    const grant = await peers.bankAcquire?.(
      { identity, family: 'search', priority: 'background', origin },
      new AbortController().signal,
    );
    return grant?.kind === 'refused' ? grant.reason : (grant?.kind ?? 'no bank');
  };
  return { peers, search };
};

/** Eight market searches on an identity, then one of each shop job: how many the market got, and the shops' answers. */
const drain = async (
  rig: Rig,
  identity?: string,
): Promise<{ readonly market: number; readonly poe2: string; readonly poe1: string }> => {
  let market = 0;
  for (let i = 0; i < 8; i += 1) {
    market += Number((await rig.search('market-watch-poe2', identity)) === 'granted');
  }
  const poe1 = await rig.search('shop-watch-poe1', identity);
  return { market, poe1, poe2: await rig.search('shop-watch-poe2', identity) };
};

const FULL = 'background-ceiling';

describe('shop-watch background reserve', () => {
  const opened: TestStore[] = [];
  afterEach(async () => {
    await Promise.all(opened.splice(0).map(async (t) => t.store.close()));
  });

  it('with the PoE2 job enabled the market gets 7 of 8 on own and the PoE2 shop the 8th, the disabled PoE1 job is not kept for, another identity gives the market all 8, and the status shows 8 of 8', async () => {
    const rig = await boot(opened, { settings: { enabled: true } });
    expect(await drain(rig)).toEqual({ market: 7, poe1: FULL, poe2: 'granted' });
    expect(rig.peers.bankStatus()?.backgroundSearches).toMatchObject({ max: 8, used: 8 });
    expect(await drain(rig, 'a-1')).toEqual({ market: 8, poe1: FULL, poe2: FULL });
    expect(rig.peers.bankStatusOf?.('a-1')?.backgroundSearches).toMatchObject({ max: 8, used: 8 });
  });

  it('both games share the one slot', async () => {
    const rig = await boot(opened, { settings: { enabled: true, poe1Enabled: true } });
    expect(await drain(rig)).toEqual({ market: 7, poe1: 'granted', poe2: FULL });
  });

  it('the PoE1 job alone keeps the slot too', async () => {
    const rig = await boot(opened, { settings: { enabled: false, poe1Enabled: true } });
    expect(await drain(rig)).toEqual({ market: 7, poe1: 'granted', poe2: FULL });
  });

  it('with both jobs off, or PoE1 on and its store closed, all 8 stay open to the market', async () => {
    const off = await boot(opened, { settings: { enabled: false } });
    expect(await drain(off)).toEqual({ market: 8, poe1: FULL, poe2: FULL });
    const closed = await boot(opened, {
      settings: { enabled: false, poe1Enabled: true },
      poe1Store: false,
    });
    expect(await drain(closed)).toEqual({ market: 8, poe1: FULL, poe2: FULL });
  });

  it('review S3: both jobs on with no own account, or with no league, keep nothing: all 8 stay open to the market', async () => {
    const both = { enabled: true, poe1Enabled: true };
    const noAccount = await boot(opened, { settings: both, ownAccounts: [''] });
    expect(await drain(noAccount)).toEqual({ market: 8, poe1: FULL, poe2: FULL });
    expect(noAccount.peers.bankStatus()?.backgroundSearches.reserved).toBe(0);
    const noLeague = await boot(opened, { settings: both, noLeague: true });
    expect(await drain(noLeague)).toEqual({ market: 8, poe1: FULL, poe2: FULL });
  });
});
