// @layer module. S30 R1, AC1, AC2: one drain per open store through the module registry. A PoE1 run of the recorded PoE1
// market learns into the PoE1 store only, a PoE2 run into PoE2's only, and a PoE1 read error stays in the PoE1 status.
// eslint-disable-next-line no-restricted-imports -- the drain yields real macrotasks between its chunks, the test yields with it
import { setImmediate as nextMacrotask } from 'node:timers/promises';
import { readFixture } from '@exile-workbench/config/testing';
import {
  itemHash,
  LeagueIdSchema,
  parseJson,
  PRICE_RUN_VERSION,
  PriceRungSchema,
  type Game,
  type PriceRung,
} from '@exile-workbench/contracts';
import type { AskRecord, LearnReport } from '@exile-workbench/store';
import { createTestStore, type TestStore } from '@exile-workbench/store/testing';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { defineModule, type BaseContext, type Peers } from '../../define-module.ts';
import { migrationFolders } from '../../migration-folders.ts';
import { testModuleContext } from '../../module-context.testing.ts';
import { registerModules, type RegistryRow } from '../../modules.ts';
import { settleStore } from '../../store-drive.testing.ts';
import { liquidityModule } from './index.ts';

const NOW_MS = 1_800_000_000_000;
const LEAGUES = {
  poe1: LeagueIdSchema.parse('Allflame'),
  poe2: LeagueIdSchema.parse('Dawn'),
} as const;
const CATEGORY = 'One-Handed Sword';
const MAX_TURNS = 400;

/** The rungs the old ladder recorded on its PoE1 sword market (S23's fixture): five drops of five stats. */
const recordedRungs = (): readonly PriceRung[] => {
  const file = parseJson(
    readFixture('packages/pricing/test/fixtures/old-pricer/full-ladder.json'),
    z.looseObject({
      cases: z.array(
        z.looseObject({
          name: z.string(),
          result: z.looseObject({ rungs: z.array(z.unknown()) }).optional(),
        }),
      ),
    }),
    'full-ladder.json',
  );
  const found = file.ok
    ? file.value.cases.find((c) => c.name === 'synthetic/identity-relaxed-one-per-search')
    : undefined;
  return z.array(PriceRungSchema).parse(found?.result?.rungs);
};

/** One PoE2 drop of ratio 2. */
const POE2_RUNGS = [
  { droppedId: 'explicit.stat_1', droppedText: 'life', totalBefore: 1, totalAfter: 3 },
] as const;

const askOf = (game: Game, rungs: readonly PriceRung[]): AskRecord => ({
  kind: 'run',
  rulesV: null,
  ownKey: null,
  ts: NOW_MS,
  runId: `run-${game}`,
  replayOf: null,
  league: LEAGUES[game],
  origin: 'panel',
  itemHash: itemHash(`sword ${game}`),
  itemText: `sword ${game}`,
  rung0Hash: `r0-${game}`,
  category: CATEGORY,
  status: 'ok',
  answer: JSON.stringify({ listings: [], rungs }),
  answerV: PRICE_RUN_VERSION,
  refusal: null,
  searches: 1,
  fetches: 1,
});

type Stores = Readonly<Record<Game, TestStore>>;
type Learned = { readonly game: Game; readonly report: LearnReport };
type Seen = { readonly learned: Learned[]; readonly broken: Set<Game> };
type ModuleStore = BaseContext['store'];

/** The game's store with each learned run's report kept, its heavy reads refused while `broken` holds the game. */
const watched = (game: Game, store: ModuleStore, seen: Seen): ModuleStore => ({
  ...store,
  liquidity: {
    ...store.liquidity,
    learn: async (run, ctx) => {
      const learned = await store.liquidity.learn(run, ctx);
      if (learned.ok) {
        seen.learned.push({ game, report: learned.value });
      }
      return learned;
    },
  },
  reads: {
    run: async (name, params) =>
      seen.broken.has(game)
        ? Promise.resolve({
            ok: false,
            error: { code: 'store.read', detail: `${game} disk I/O error` },
          })
        : store.reads.run(name, params),
  },
});

/** The liquidity module through the registry run, and the peers another module reads. */
const registered = async (stores: Stores, seen: Seen, stops: (() => Promise<void>)[]) => {
  const held: { peers?: Peers } = {};
  const probe = defineModule({
    name: 'probe',
    dependsOn: ['liquidity'],
    optional: false,
    settings: z.strictObject({}),
    register: async (ctx) => {
      held.peers = ctx.peers;
      return Promise.resolve({});
    },
  });
  const modules = [liquidityModule, probe] as const;
  const rows = modules.map((m): RegistryRow => ({ name: m.name, state: 'starting', error: null }));
  const byGame = {
    poe1: watched('poe1', stores.poe1.store, seen),
    poe2: watched('poe2', stores.poe2.store, seen),
  } as const;
  const shared = testModuleContext('shared', {
    store: byGame.poe2,
    storeFor: (game) => ({ ok: true, value: byGame[game] }),
  });
  const run = await registerModules({
    modules,
    rows,
    contextFor: (name) => ({ ...shared, name }),
    settingsFor: () => ({}),
    onStop: (_name, stop) => {
      stops.push(stop);
    },
  });
  if (!run.ok || held.peers === undefined) {
    throw new Error('the registry run failed');
  }
  return { rows, peers: held.peers };
};

const rigOf = async (stops: (() => Promise<void>)[]) => {
  const stores: Stores = {
    poe1: createTestStore({ folders: migrationFolders(), now: NOW_MS }),
    poe2: createTestStore({ folders: migrationFolders(), now: NOW_MS }),
  };
  stops.push(
    async () => stores.poe1.store.close(),
    async () => stores.poe2.store.close(),
  );
  const seen: Seen = { learned: [], broken: new Set() };
  return {
    ...seen,
    ...(await registered(stores, seen, stops)),
    /** Turns both stores' writers and the drains' macrotasks until `done` holds, bounded. */
    until: async (done: () => boolean): Promise<void> => {
      for (let turn = 0; turn < MAX_TURNS && !done(); turn += 1) {
        await stores.poe1.mono.advanceAsync(0);
        await stores.poe2.mono.advanceAsync(0);
        await nextMacrotask();
      }
      expect(done()).toBe(true);
    },
    record: async (game: Game, rungs: readonly PriceRung[]): Promise<void> => {
      const { store, mono } = stores[game];
      const written = await settleStore(mono, store.pricing.recordAsk(askOf(game, rungs)));
      expect(written.ok).toBe(true);
    },
    viewOf: (game: Game) => stores[game].store.liquidity.view(LEAGUES[game], CATEGORY),
    lastIdOf: (game: Game) => {
      const progress = stores[game].store.liquidity.progress();
      return progress.ok ? progress.value.lastCheckId : progress.error;
    },
  };
};

const withLiquidity = async (
  body: (t: Awaited<ReturnType<typeof rigOf>>) => Promise<void>,
): Promise<void> => {
  const stops: (() => Promise<void>)[] = [];
  try {
    await body(await rigOf(stops));
  } finally {
    for (const stop of stops.toReversed()) {
      await stop();
    }
  }
};

describe('liquidity per game', () => {
  it('with both stores open a stored PoE1 price run on a recorded PoE1 market drains liquidity_samples rows into state-poe1.db and none into state-poe2.db, and a PoE2 run still drains into state-poe2.db only', async () => {
    await withLiquidity(async (t) => {
      await t.record('poe1', recordedRungs());
      t.peers.liquidityFor?.('poe1')?.learnSoon();
      await t.until(() => t.learned.length === 1);
      // A learned run's report counts the liquidity_samples rows its one op appended.
      expect(t.learned.map(({ game, report }) => [game, report.rungs, report.samples])).toEqual([
        ['poe1', 5, 5],
      ]);
      const poe1 = new Map(
        [
          'item.physical_dps',
          'nt:of Ferocity#T2',
          "nt:The Shaper's#T2",
          'nt:of Shaping#T2',
          'implicit.stat_624954515',
        ].map((key) => [key, { ewma: 1, samples: 1 }] as const),
      );
      expect(t.viewOf('poe1')).toEqual({ ok: true, value: poe1 });
      expect(t.viewOf('poe2')).toEqual({ ok: true, value: new Map() });
      expect([t.lastIdOf('poe1'), t.lastIdOf('poe2')]).toEqual([1, 0]);
      expect(t.peers.liquidityFor?.('poe1')?.view(LEAGUES.poe1, CATEGORY)).toEqual({ view: poe1 });

      await t.record('poe2', POE2_RUNGS);
      t.peers.liquidity?.learnSoon();
      await t.until(() => t.learned.length === 2);
      expect(t.learned[1]).toMatchObject({ game: 'poe2', report: { samples: 1 } });
      expect(t.viewOf('poe2')).toEqual({
        ok: true,
        value: new Map([['explicit.stat_1', { ewma: 2, samples: 1 }]]),
      });
      expect(t.viewOf('poe1')).toEqual({ ok: true, value: poe1 });
    });
  });
});

describe('liquidity per game failures', () => {
  it('a PoE1 store answering a read error leaves the PoE2 drain going, the module row ready, and liquidityFor poe1 status error naming it, null again after the next good drain', async () => {
    await withLiquidity(async (t) => {
      const poe1 = () => t.peers.liquidityFor?.('poe1');
      t.broken.add('poe1');
      poe1()?.learnSoon();
      await t.until(() => poe1()?.status().error === 'store.read');

      await t.record('poe2', POE2_RUNGS);
      t.peers.liquidity?.learnSoon();
      await t.until(() => t.learned.length === 1);
      expect(t.learned[0]?.game).toBe('poe2');
      expect(t.peers.liquidity?.status()).toEqual({ backlog: 0, unreadable: 0, stuck: null });
      expect(t.rows).toEqual([
        { name: 'liquidity', state: 'ready', error: null },
        { name: 'probe', state: 'ready', error: null },
      ]);

      t.broken.delete('poe1');
      await t.record('poe1', recordedRungs());
      poe1()?.learnSoon();
      await t.until(() => t.learned.length === 2 && poe1()?.status().error === null);
      expect(t.learned[1]).toMatchObject({ game: 'poe1', report: { samples: 5 } });
    });
  });
});
