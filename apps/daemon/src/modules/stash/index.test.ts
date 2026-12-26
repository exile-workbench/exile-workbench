// @layer module. S15d AC1, R1, R2, R4, S29 R6, R10, AC8: the stash module's screens, its register over a PoE1 store and without one.
import type { Game, HubScreen } from '@exile-workbench/contracts';
import type { StashStore } from '@exile-workbench/store';
import { createTestStore, type TestStore } from '@exile-workbench/store/testing';
import type { TradeClientOf } from '@exile-workbench/trade';
import { createJob, type InProcessSpec } from '@exile-workbench/workers';
import { fastify, type FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import type { BaseContext } from '../../define-module.ts';
import { useZodProvider } from '../../http/zod-provider.ts';
import { migrationFolders } from '../../migration-folders.ts';
import { basePeers, testModuleContext } from '../../module-context.testing.ts';
import { settleStore } from '../../store-drive.testing.ts';
import { stashModule } from './index.ts';
import { ACCOUNT, clientRig, leagueOf, tooMany } from './stash-rig.testing.ts';

/** The register's parts: its screens and specs, `onStart` run when a defined job starts. */
const contextOf = (parts: Partial<BaseContext>, onStart: () => void = () => undefined) => {
  const screens: HubScreen[] = [];
  const specs: InProcessSpec[] = [];
  const app = useZodProvider(fastify());
  const ctx = testModuleContext('stash', {
    routes: app,
    hub: {
      screen: (screen) => {
        screens.push(screen);
      },
      screens: () => [],
    },
    jobs: {
      define: (spec) => {
        if (spec.kind === 'child') {
          throw new Error('stash defines no child job');
        }
        specs.push(spec);
        const clock = { now: () => 0, setTimer: () => () => undefined };
        return {
          ...createJob(spec, { clock, wallMs: () => 0, rng: () => 0.5 }),
          start: onStart,
          stop: async () => Promise.resolve(),
        };
      },
      state: { get: () => ({ ok: true, value: null }), put: () => undefined },
    },
    leagueOf: () => leagueOf(),
    ownAccounts: () => ['', ACCOUNT],
    ...parts,
  });
  return { ctx, app, screens, specs };
};

/** `storeFor` over a test store, its interrupted close settled on the fake clock. */
const storeForOf = (test: TestStore): BaseContext['storeFor'] => {
  const { stash } = test.store;
  const settled: StashStore = {
    ...stash,
    closeInterrupted: async (nowMs) => settleStore(test.mono, stash.closeInterrupted(nowMs)),
  };
  return () => ({ ok: true, value: { ...test.store, stash: settled } });
};

/** S29 R16: on whatever the section says. */
const PRUNE = ['stash-prune-poe1', true] as const;

describe('stash module', () => {
  const opened: TestStore[] = [];
  const apps: FastifyInstance[] = [];
  afterEach(async () => {
    await Promise.all(apps.splice(0).map(async (app) => app.close()));
    await Promise.all(opened.splice(0).map(async (t) => t.store.close()));
  });

  it('registers stash then snapshots for poe1 with reason M3 in section wealth, and with no PoE1 store defines no job, provides nothing and answers its routes 503', async () => {
    const { ctx, app, screens, specs } = contextOf({
      storeFor: () => ({ ok: false, error: { code: 'store.unavailable', game: 'poe1' } }),
    });
    apps.push(app);
    const started = await stashModule.start(ctx, {});
    expect(screens).toEqual([
      { id: 'stash', section: 'wealth', title: 'Stash', games: ['poe1'], noData: {} },
      {
        id: 'snapshots',
        section: 'wealth',
        title: 'Snapshots',
        games: ['poe1'],
        noData: {},
      },
    ]);
    expect(specs).toEqual([]);
    expect(started).toEqual({});
    const answer = await app.inject({ method: 'GET', url: '/stash/tabs' });
    expect([answer.statusCode, answer.json()]).toEqual([
      503,
      { code: 'internal_error', message: 'PoE1 store unavailable' },
    ]);
    expect(stashModule.name).toBe('stash');
    expect(stashModule.dependsOn).toEqual(['jobs']);
    expect(stashModule.optional).toBe(true);
    expect(stashModule.settings.safeParse({}).success).toBe(true);
  });

  it('with a PoE1 store it defines stash-watch-poe1, off with the section fresh and on with it, a league and an account, and serves the store on its routes', async () => {
    const test = createTestStore({ folders: migrationFolders() });
    opened.push(test);
    const storeFor = storeForOf(test);
    const storePart = storeFor === undefined ? {} : { storeFor };
    const off = contextOf(storePart);
    const on = contextOf(storePart);
    const nobody = contextOf({ ...storePart, ownAccounts: () => [''] });
    apps.push(off.app, on.app, nobody.app);
    const started = await stashModule.start(off.ctx, {});
    await stashModule.start(on.ctx, { poe1Enabled: true });
    await stashModule.start(nobody.ctx, { poe1Enabled: true });
    const seen = [off, on, nobody].map(({ specs }) => specs.map((s) => [s.name, s.enabled()]));
    expect(seen).toEqual([
      [['stash-watch-poe1', false], PRUNE],
      [['stash-watch-poe1', true], PRUNE],
      [['stash-watch-poe1', false], PRUNE],
    ]);
    expect(started.provides).toBeUndefined();
    const answer = await off.app.inject({ method: 'GET', url: '/stash/tabs' });
    expect([answer.statusCode, answer.json()]).toEqual([200, { league: leagueOf(), tabs: [] }]);
    await started.stop?.();
  });

  it('a scheduled walk with no stored poe.ninja pass asks for one (R14)', async () => {
    const test = createTestStore({ folders: migrationFolders() });
    opened.push(test);
    const storeFor = storeForOf(test);
    const trade = clientRig((inner) => inner);
    trade.answers.set('0', tooMany());
    const clients: { readonly [K in Game]: TradeClientOf<K> | undefined } = {
      poe1: trade.client,
      poe2: undefined,
    };
    const counted = { wanted: 0 };
    const ninjaPoe1 = {
      latest: () => null,
      priors: () => [],
      asked: () => {
        counted.wanted += 1;
        return null;
      },
      passAgeMs: () => null,
    };
    const { ctx, app, specs } = contextOf({
      ...(storeFor === undefined ? {} : { storeFor }),
      peers: { ...basePeers(), ninjaPoe1, tradeFor: (game) => clients[game] },
    });
    apps.push(app);
    await stashModule.start(ctx, { poe1Enabled: true });
    const tick = specs[0]?.tick(new AbortController().signal, 'schedule');
    expect([await tick, counted.wanted, trade.sent()]).toEqual(['yielded', 1, ['1:0']]);
  });

  it('a register over a snapshot left open closes it complete 0 error interrupted before the job starts', async () => {
    const test = createTestStore({ folders: migrationFolders() });
    opened.push(test);
    const { stash } = test.store;
    await settleStore(test.mono, stash.openSnapshot(leagueOf(), 1000));
    const atStart: unknown[] = [];
    const storeFor = storeForOf(test);
    const { ctx, app } = contextOf(storeFor === undefined ? {} : { storeFor }, () => {
      const read = stash.snapshots(leagueOf(), null, 10);
      atStart.push(read.ok ? read.value : read.error);
    });
    apps.push(app);
    await stashModule.start(ctx, {});
    const closed = [
      {
        id: 1,
        takenAtMs: 1000,
        closedAtMs: ctx.clock.nowMs(),
        complete: false,
        error: 'interrupted',
        totalChaos: null,
        divineChaos: null,
        passAtMs: null,
        tabsWalked: null,
      },
    ];
    // Each of the two jobs starts after it.
    expect(atStart).toEqual([closed, closed]);
  });
});
