// @layer module. POST /price through the price module as registered, over the rows a real PoE1 store learned
// and the recorded market of the old ladder's `oracle-agreed` case. The PoE1 run
// ranks by its game's rows, asks the count oracle and calls its game's learnSoon after its row; PoE2's answer is the same
// bytes with and without PoE1 rows (its price fixtures are replayed unedited by their own suites).
import { parseJson, PriceRunSchema, type Game } from '@exile-workbench/contracts';
import { learnRung, rungKeyOf, type RateTable } from '@exile-workbench/pricing';
import { createTestStore } from '@exile-workbench/store/testing';
import type { TradeClientOf } from '@exile-workbench/trade';
import { afterEach, describe, expect, it } from 'vitest';
import { archivedRates, ninjaWith } from '../../ladder-ask.testing.ts';
import type { BaseContext, LiquidityPeers, Peers } from '../../define-module.ts';
import { migrationFolders } from '../../migration-folders.ts';
import { basePeers, storeWith, testModuleContext } from '../../module-context.testing.ts';
import { poe1PassOf as storedPoe1Pass } from '../../poe1-pass.testing.ts';
import { settleStore } from '../../store-drive.testing.ts';
import { health, memoryStore } from './ask-testing.ts';
import { priceModule } from './index.ts';
import {
  CATEGORY,
  gameDataOf,
  groupsOf,
  LEAGUES,
  marketClient,
  NOW_MS,
  recorded,
  statsOf,
  type Recorded,
} from './recorded-market.testing.ts';

// The stat the recorded run's oracle agreed to drop, and the one the learned row marks noise.
const RECORDED_DROP = 'explicit.stat_1263695895';

const unused = (): never => {
  throw new Error('not used');
};

const rates = (): RateTable => archivedRates(NOW_MS);

const ninjaPoe2 = () => ninjaWith(rates());

type LiquidityFor = NonNullable<Peers['liquidityFor']>;

describe('PoE1 price with learned liquidity', () => {
  const stops: (() => Promise<void>)[] = [];
  afterEach(async () => {
    for (const stop of stops.splice(0).toReversed()) {
      await stop();
    }
  });

  /** A PoE1 store that learned the recorded run's rungs, as PoE1's peer (its own drain: liquidity/per-game.module.test.ts). */
  const learnedPoe1 = async (c: Recorded): Promise<LiquidityFor> => {
    const { store, mono } = createTestStore({ folders: migrationFolders(), now: NOW_MS });
    stops.push(async () => store.close());
    const progress = store.liquidity.progress();
    const learned = await settleStore(
      mono,
      store.liquidity.learn(
        {
          checkId: 1,
          ts: NOW_MS,
          league: LEAGUES.poe1,
          category: CATEGORY,
          // The recorded rung without its value key: the row is the stat's own, which the run's stats carry.
          rungs: c.result.rungs.map(({ droppedId, totalBefore, totalAfter }) => ({
            droppedId,
            totalBefore,
            totalAfter,
          })),
        },
        {
          gen: progress.ok ? progress.value.gen : -1,
          learner: { keyOf: rungKeyOf, learn: learnRung },
        },
      ),
    );
    expect(learned).toMatchObject({ ok: true, value: { samples: 1 } });
    const view = (league: string, category: string | null) => {
      const read = store.liquidity.view(league, category);
      return read.ok ? { view: read.value } : { unreadable: read.error.code };
    };
    const peers: { readonly [G in Game]: LiquidityPeers[G] | undefined } = {
      poe1: { view, learnSoon: unused, status: unused },
      poe2: undefined,
    };
    return (game) => peers[game];
  };

  /** The price module started over the peers; `events` holds what it did to the store and the peer, in order. */
  const priceRig = async (c: Recorded, liquidityFor: LiquidityFor | undefined) => {
    const events: string[] = [];
    const sent: string[] = [];
    const stats = statsOf(c);
    const memories = {
      poe1: memoryStore({ readFails: false, nowMs: NOW_MS }),
      poe2: memoryStore({ readFails: false, nowMs: NOW_MS }),
    } as const;
    const storeOf = (game: Game): BaseContext['store'] => ({
      ...storeWith({
        append: unused,
        appendAnswer: unused,
        appendLine: unused,
        writable: unused,
        read: unused,
      }),
      pricing: {
        ...memories[game].pricing,
        recordAsk: async (row) => {
          const done = await memories[game].pricing.recordAsk(row);
          events.push(`recorded ${game}`);
          return done;
        },
        checksByIds: unused,
        recordMarketWatchRun: unused,
      },
      health: health({ writable: true, nowMs: NOW_MS }),
    });
    const watched: LiquidityFor | undefined =
      liquidityFor === undefined
        ? undefined
        : (game) => {
            const peer = liquidityFor(game);
            return peer === undefined
              ? undefined
              : {
                  ...peer,
                  view: (league: string, category: string | null) => {
                    events.push(`view ${game} ${league} ${String(category)}`);
                    return peer.view(league, category);
                  },
                  learnSoon: () => {
                    events.push(`learnSoon ${game}`);
                  },
                };
          };
    const trade2 = marketClient(c, sent);
    const clients: { readonly [G in Game]: TradeClientOf<G> | undefined } = {
      poe1: { ...trade2, leagues: unused, stashTabs: unused },
      poe2: trade2,
    };
    const ctx = testModuleContext('price', {
      status: { fail: () => undefined, off: () => undefined },
      leagueOf: (game) => LEAGUES[game],
      poe2League: () => LEAGUES.poe2,
      gameData: { ok: true, value: gameDataOf('poe2', stats) },
      gameDataOf: (game) => ({ ok: true, value: gameDataOf(game, stats) }),
      store: storeOf('poe2'),
      storeFor: (game) => ({ ok: true, value: storeOf(game) }),
      peers: {
        ...basePeers(),
        trade2,
        tradeFor: (game) => clients[game],
        ninja: ninjaPoe2(),
        ninjaPoe1: {
          latest: () => storedPoe1Pass(LEAGUES.poe1, NOW_MS - 60_000),
          priors: () => [],
          asked: () => storedPoe1Pass(LEAGUES.poe1, NOW_MS - 60_000),
          passAgeMs: () => null,
        },
        ...(watched === undefined ? {} : { liquidityFor: watched }),
      },
    });
    const started = await priceModule.start(ctx, {});
    await ctx.routes.ready();
    stops.push(
      async () => started.stop?.(),
      async () => ctx.routes.close(),
    );
    const price = async (game: Game) => {
      const answer = await ctx.routes.inject({
        method: 'POST',
        url: '/price',
        headers: { 'content-type': 'application/json' },
        payload: JSON.stringify({
          game,
          itemText: 'Rarity: Rare',
          unit: game === 'poe1' ? 'chaos' : 'exalted',
        }),
      });
      return { status: answer.statusCode, body: answer.body };
    };
    const runOf = (game: Game) => {
      const run = parseJson(memories[game].rows.at(-1)?.answer ?? '', PriceRunSchema, 'PriceRun');
      if (!run.ok) {
        throw new Error(JSON.stringify(run.error.issues));
      }
      return run.value;
    };
    return { events, sent, price, runOf };
  };

  it("a PoE1 run on a recorded market after learned rows exist for its category carries them in RunContext.liquidity, asks the count oracle as S13's PoE2 cases do, and calls learnSoon after the stored run, and every PoE2 price fixture answers byte-equal", async () => {
    const c = recorded();
    const liquidityFor = await learnedPoe1(c);
    const rig = await priceRig(c, liquidityFor);

    expect((await rig.price('poe1')).status).toBe(200);
    expect(rig.events).toEqual([
      `view poe1 ${LEAGUES.poe1} ${CATEGORY}`,
      'recorded poe1',
      'learnSoon poe1',
    ]);
    const run = rig.runOf('poe1');
    expect(run.dropOrderPreview.map((e) => [e.text, e.source])).toContainEqual([
      `text of ${RECORDED_DROP}`,
      'blended',
    ]);
    // The second search is the oracle's count group over the droppable stats, as the liquidity module's PoE2 cases send it.
    const ids = statsOf(c).flatMap((s) => s.tradeIds);
    const [, second] = rig.sent.map((text) => groupsOf(text));
    expect(second).toEqual([['count', expect.arrayContaining(ids)]]);
    expect(run.steps.map((s) => s.kind)).toEqual(['rung0', 'oracle', 'drop']);
    expect(run.countOracle).toMatchObject({ spent: 1, total: 400, page: 8, abstained: 8 });

    // PoE2: the same bytes with PoE1's rows and peer there and with neither, PoE1's peer never asked.
    const beside = await priceRig(c, liquidityFor);
    const alone = await priceRig(c, undefined);
    const answers = [await beside.price('poe2'), await alone.price('poe2')];
    expect(answers[0]?.status).toBe(200);
    expect(answers[0]).toEqual(answers[1]);
    expect(beside.sent).toEqual(alone.sent);
    expect(beside.events).toEqual(['recorded poe2']);
  });
});
