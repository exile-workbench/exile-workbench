// @layer module. S12b R18, AC36, AC41: the tick over the bank's own hourly background ceiling (S2 R16, R34).
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import { readFixture } from '@exile-workbench/config/testing';
import { QueryIdSchema, type Result } from '@exile-workbench/contracts';
import type { GameData } from '@exile-workbench/game-data';
import { ensureEe2CoreBundle } from '@exile-workbench/game-data/build';
import { MAX_SEARCHES, maxReplaySearches } from '@exile-workbench/pricing';
import type { RunLink, Store } from '@exile-workbench/store';
import { createTestStore } from '@exile-workbench/store/testing';
import { emptyBackgroundCeiling } from '@exile-workbench/trade/testing';
import { migrationFolders } from '../../migration-folders.ts';
import { openGameData } from '../../start/game-data.ts';
import { depsOf, listingOf } from './cold-start.testing.ts';
import { coldStart } from './cold-start.ts';
import { MARKET_WATCH_INTERVAL_MS } from './job.ts';
import { drive } from './market-watch-fakes.ts';
import { missed, type PassResult } from './pass.ts';
import { listing, NOW, queueLeague, sourceRow } from './tick-queue.testing.ts';
import { tick, type TickDeps } from './tick.ts';
import { searchRoomOf, tradeDeps } from './trade-deps.ts';

type GrantCeiling = ReturnType<ReturnType<typeof emptyBackgroundCeiling>['reserving']>;

/** The room the bank's status shows this job: one of the 8 kept for the shop watch. */
const roomOf = (
  ceiling: ReturnType<typeof emptyBackgroundCeiling>,
  at: { readonly ms: number },
): (() => number) =>
  searchRoomOf(() => ({
    max: 8,
    periodSec: 3600,
    used: ceiling.used(at.ms),
    reserved: 1,
    resetMs: 0,
  }));

/** Two days of ticks. */
const TICKS = 96;

/** Two days of ticks whose replays pay `perPass` searches each, the passes written and the searches of refused ones. */
const twoDays = async (perPass: number) => {
  const ceiling = emptyBackgroundCeiling();
  const listings = [1, 2, 3].map(listing);
  const source = sourceRow(1);
  const link: RunLink = {
    checkId: 1,
    ts: source.ts,
    kind: 'replay',
    status: 'ok',
    verdict: 'ok',
  };
  const market = ceiling.reserving(1);
  const at = { ms: 0 };
  const seen = { wrote: 0, wasted: 0, defers: 0 };
  const replay = (): PassResult => {
    at.ms += 5_000;
    for (let paid = 0; paid < perPass; paid += 1) {
      if (!market.canGrant(at.ms)) {
        seen.wasted += paid;
        return missed('bank-refused', 'background-ceiling');
      }
      market.record(at.ms);
    }
    seen.wrote += 1;
    return { kind: 'wrote', pass: 'replay', verdict: 'ok', vanished: 0 };
  };
  const room = roomOf(ceiling, at);
  const deps: TickDeps = {
    ports: {
      listings: () => ({ ok: true, value: listings }),
      queueView: () => ({
        ok: true,
        value: {
          lastAskedAt: () => link.ts,
          newestRun: () => link,
          runs: () => [link],
          deferral: () => null,
        },
      }),
      soldMap: () => ({ ok: true, value: new Map() }),
      sourceRows: () => ({ ok: true, value: [source] }),
      defer: async () => {
        seen.defers += 1;
        return Promise.resolve({ ok: true, value: undefined });
      },
    },
    league: queueLeague,
    nowMs: () => NOW,
    replayFits: () => room() >= maxReplaySearches('poe2'),
    coldStartFits: () => true,
    replay: async () => Promise.resolve(replay()),
    coldStart: async () => Promise.reject(new Error('every listing has a source run')),
    log: { info: () => undefined },
  };
  for (let n = 0; n < TICKS; n += 1) {
    await tick(deps);
    at.ms += MARKET_WATCH_INTERVAL_MS;
  }
  return seen;
};

const GAME_DATA_DIR = fileURLToPath(new URL('../../../../../packages/game-data/', import.meta.url));

/** The archive line of the recorded row whose price run asks the most searches: a rare sword with three skills. */
const longestWalk = (): string => {
  const row = readFixture('packages/game-data/test/fixtures/poe2/listings/items-1-0.ndjson')
    .split('\n')
    .find((line) => line.startsWith('{"name":"longest-walk"'));
  const item = row?.slice(row.indexOf('"item":') + 7, row.lastIndexOf(',"text":'));
  if (item === undefined) {
    throw new Error('no longest-walk row');
  }
  return JSON.stringify({
    kind: 'fetch',
    body: `{"result":[{"id":"mine0001","listing":{},"item":${item}}]}`,
  });
};

/** The kind and status of the one listing's newest row, undefined with none. */
const writtenOf = (store: Pick<Store, 'marketWatch' | 'pricing'>) => {
  const view = store.marketWatch.queueView(queueLeague());
  const run = view.ok ? view.value.newestRun(listingOf().listingId) : null;
  const rows = store.pricing.checksByIds(run === null ? [] : [run.checkId]);
  return { kind: rows.ok ? rows.value[0]?.kind : 'unread', status: run?.status };
};

/** A market with no listing, each search one grant of the ceiling or the bank's own refusal. */
const emptyMarket = (o: {
  readonly market: GrantCeiling;
  readonly at: { readonly ms: number };
  readonly seen: { paid: number };
}): ReturnType<typeof tradeDeps> => {
  const { market, at, seen } = o;
  return tradeDeps(
    {
      search: async ({ body }) => {
        if (!market.canGrant(at.ms)) {
          return Promise.resolve({
            ok: false,
            error: {
              kind: 'refused',
              reason: 'budget',
              retryAfterMs: market.retryAfterMs(at.ms),
              detail: 'background-ceiling',
            },
            archived: null,
          });
        }
        market.record(at.ms);
        seen.paid += 1;
        const answer = { id: QueryIdSchema.parse(`q${String(seen.paid)}`), result: [], total: 0 };
        return Promise.resolve({
          ok: true,
          value: { answer, body, archived: null, recordId: null },
          archived: null,
        });
      },
      fetch: async () => Promise.reject(new Error('an empty market has no page')),
    },
    queueLeague(),
  );
};

describe('a cold start over the hourly ceiling', () => {
  let gameData: Result<GameData, string> = { ok: false, error: 'not built' };
  beforeAll(async () => {
    gameData = await openGameData(
      { dir: GAME_DATA_DIR, bundleUrl: await ensureEe2CoreBundle() },
      () => undefined,
    );
  }, 120_000);

  /**
   * Two days of ticks over one listing on an empty market, the shop watch taking `others` searches of each hour;
   * an `endless` bank has no ceiling, so the walk asks all it wants.
   */
  const coldDays = async (others: number, bank: 'hourly' | 'endless' = 'hourly') => {
    const endless = bank === 'endless';
    const { store, mono } = createTestStore({ folders: migrationFolders(), now: NOW });
    const ceiling = emptyBackgroundCeiling();
    const at = { ms: 0 };
    const market = endless
      ? { canGrant: () => true, record: () => undefined, retryAfterMs: () => 0 }
      : ceiling.reserving(1);
    const seen = { paid: 0, defers: 0 };
    const room = roomOf(ceiling, at);
    const data = gameData;
    if (!data.ok) {
      throw new Error(data.error);
    }
    const base = depsOf(store, {
      seen: [],
      build: data.value.buildListingInput,
      line: longestWalk(),
    });
    const empty = emptyMarket({ market, at, seen });
    const deps: TickDeps = {
      ports: {
        ...base.ports,
        listings: () => ({ ok: true, value: [listingOf(undefined, 0)] }),
        queueView: () => store.marketWatch.queueView(queueLeague()),
        soldMap: () => ({ ok: true, value: new Map() }),
        sourceRows: () => ({ ok: true, value: [] }),
        defer: async () => {
          seen.defers += 1;
          return Promise.resolve({ ok: true, value: undefined });
        },
      },
      league: queueLeague,
      nowMs: () => NOW,
      replayFits: () => room() >= maxReplaySearches('poe2'),
      coldStartFits: () => room() >= MAX_SEARCHES,
      replay: async () => Promise.reject(new Error('the listing has no source run')),
      coldStart: async (own) =>
        coldStart(own, {
          ...base,
          trade: { ...base.trade, ...empty },
          ...(endless ? {} : { maxSearches: room() }),
        }),
      log: { info: () => undefined },
    };
    for (let n = 0; n < TICKS; n += 1) {
      // The shop watch runs hourly, every other tick.
      Array.from({ length: n % 2 === 0 ? others : 0 }).forEach(() => {
        ceiling.record(at.ms);
      });
      await drive(mono, tick(deps));
      at.ms += MARKET_WATCH_INTERVAL_MS;
    }
    const written = writtenOf(store);
    await drive(mono, store.close());
    return { ...seen, ...written };
  };

  it('AC41: an item whose walk asks 8 searches on an empty market ends in one written run inside the room it started with, none of its searches thrown away and none deferred', async () => {
    const run = { kind: 'run', status: 'no-market', defers: 0 };
    expect(await coldDays(0)).toEqual({ ...run, paid: 7 });
    expect(await coldDays(2)).toEqual({ ...run, paid: 5 });
  });

  it('AC41: with no ceiling its walk asks its 8 searches and the one retry of its rage roll (S4 R13)', async () => {
    expect(await coldDays(0, 'endless')).toMatchObject({ paid: 9, status: 'no-market' });
  });

  it('AC41: with less room than a normal budget all day it waits undeferred and pays nothing', async () => {
    expect(await coldDays(3)).toMatchObject({ paid: 0, defers: 0, kind: undefined });
  });
});

describe('the tick over the hourly ceiling', () => {
  it('starts a replay only while its 3 searches fit: none is refused half-way, none deferred, two passes an hour write', async () => {
    expect(await twoDays(3)).toEqual({ wrote: TICKS, wasted: 0, defers: 0 });
  });

  it('a market that needs no sweep fits more passes into the same hour, none thrown away', async () => {
    const unswept = await twoDays(1);
    expect([unswept.wasted, unswept.defers]).toEqual([0, 0]);
    expect(unswept.wrote).toBeGreaterThan(2 * TICKS);
  });
});
