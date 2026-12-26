// @layer unit (in-memory SQLite migrated with every module's folders, the writer over a memory archive and fake clocks). S12b R12, R14, E-S12b-11, E-S12b-22: the price module's store API for market-watch.
import type Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { readFixture } from '@exile-workbench/config/testing';
import { itemHash, LeagueIdSchema, PRICE_RUN_VERSION } from '@exile-workbench/contracts';
import { FakeMonoClock, FakeWallClock, fakeStoreClocks } from '../../testing/fake-clocks.ts';
import { fullSchemaFolders } from '../../testing/full-schema.ts';
import { MemoryArchive } from '../../testing/memory-archive.ts';
import { migratedMemoryDb } from '../../testing/migrated-db.ts';
import { createAppender } from '../archive/appender.ts';
import type { StoreLogger } from '../deps.ts';
import { createWriter } from '../writer/writer.ts';
import { createPricing, type Pricing } from './pricing.ts';
import type { AskRecord } from './queries.ts';

const NOW = Date.UTC(2026, 9, 31, 12, 0, 0);
const LEAGUE = LeagueIdSchema.parse('Rise of the Abyssal');
const RUNG0 = 'rung0-ring';
const OWN_KEY = 'own-key-k';
const RUN_RING = readFixture('packages/contracts/fixtures/price/run-ring.json');
const silent = {
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
} as const satisfies StoreLogger;

const ask = (overrides: Partial<AskRecord>): AskRecord => ({
  kind: 'run',
  ts: NOW,
  runId: 'run-ring',
  replayOf: null,
  league: LEAGUE,
  origin: 'panel',
  itemHash: itemHash('Sapphire Ring'),
  itemText: 'Sapphire Ring',
  rung0Hash: RUNG0,
  category: 'ring',
  status: 'ok',
  answer: RUN_RING,
  answerV: PRICE_RUN_VERSION,
  refusal: null,
  searches: 3,
  fetches: 2,
  rulesV: 1,
  ownKey: OWN_KEY,
  ...overrides,
});

const harness = (): {
  readonly db: Database.Database;
  readonly pricing: Pricing;
  readonly settle: <T>(p: Promise<T>) => Promise<T>;
} => {
  const mono = new FakeMonoClock();
  const clocks = fakeStoreClocks(new FakeWallClock(NOW), mono);
  const db = migratedMemoryDb(fullSchemaFolders());
  const appender = createAppender({
    fs: new MemoryArchive(mono),
    clocks,
    logger: silent,
    onResult: () => undefined,
  });
  const writer = createWriter({ db, appender, clocks, logger: silent });
  return {
    db,
    pricing: createPricing({ writer, readDb: db, clocks }),
    settle: async (p) => {
      await mono.advanceAsync(0);
      return p;
    },
  };
};

const reprice = (replayOf: number): AskRecord =>
  ask({ kind: 'reprice', replayOf, origin: 'market-watch', runId: 'run-replay', searches: 1 });

describe('pricing market-watch api', () => {
  it('recordMarketWatchRun writes one price_checks row of kind reprice with its replay_of, origin market-watch and answer_v, hands its row id to the tail, and checksByIds answers the rows of the given ids with answer, answer_v, kind, status, item_text, item_hash, rung0_hash, category, rules_v and own_key, an unknown id absent', async () => {
    const h = harness();
    const source = await h.settle(h.pricing.recordAsk(ask({})));
    expect(source.ok).toBe(true);
    const sourceId = source.ok ? source.value.rowId : -1;

    const handed: number[] = [];
    const tail = {
      bytes: 10,
      run: (db: Database.Database, checkId: number) => {
        handed.push(checkId);
        db.prepare(
          'INSERT INTO market_watch_runs (check_id, ts, league, listing_id, kind, status, verdict) VALUES (?, ?, ?, ?, ?, ?, ?)',
        ).run(checkId, NOW, LEAGUE, 'listingA', 'replay', 'ok', 'ok');
      },
    };
    const written = await h.settle(h.pricing.recordMarketWatchRun(reprice(sourceId), tail));
    expect(written.ok).toBe(true);
    const rowId = written.ok ? written.value.rowId : -1;
    expect(handed).toEqual([rowId]);
    expect(h.db.prepare('SELECT check_id FROM market_watch_runs').all()).toEqual([
      { check_id: rowId },
    ]);
    expect(
      h.db
        .prepare('SELECT kind, replay_of, origin, answer_v FROM price_checks WHERE id = ?')
        .get(rowId),
    ).toEqual({ kind: 'reprice', replay_of: sourceId, origin: 'market-watch', answer_v: 1 });

    const read = h.pricing.checksByIds([rowId, 9999, sourceId]);
    expect(read.ok).toBe(true);
    const byId = new Map((read.ok ? read.value : []).map((row) => [row.id, row]));
    expect([...byId.keys()].toSorted((a, b) => a - b)).toEqual([sourceId, rowId]);
    expect(byId.get(rowId)).toEqual({
      id: rowId,
      ts: NOW,
      kind: 'reprice',
      answer: RUN_RING,
      answerV: PRICE_RUN_VERSION,
      status: 'ok',
      itemText: 'Sapphire Ring',
      itemHash: itemHash('Sapphire Ring'),
      rung0Hash: RUNG0,
      category: 'ring',
      refusal: null,
      rulesV: 1,
      ownKey: OWN_KEY,
    });
    expect(h.pricing.checksByIds([])).toEqual({ ok: true, value: [] });

    // More ids than one statement binds: read in chunks, the rows still answered.
    const many = Array.from({ length: 1200 }, (_, i) => i + 10_000);
    const chunked = h.pricing.checksByIds([...many, rowId]);
    expect(chunked.ok ? chunked.value.map((r) => r.id) : []).toEqual([rowId]);
  });

  it('a tail that throws rolls the price_checks row back with it and the call answers Err, and queryCached never serves a kind reprice row', async () => {
    const h = harness();
    const throwing = {
      bytes: 1,
      run: () => {
        throw Object.assign(new Error('constraint'), { code: 'SQLITE_CONSTRAINT_PRIMARYKEY' });
      },
    };
    const failed = await h.settle(h.pricing.recordMarketWatchRun(reprice(1), throwing));
    expect(failed.ok).toBe(false);
    expect(h.db.prepare('SELECT count(*) AS n FROM price_checks').get()).toEqual({ n: 0 });

    const written = await h.settle(
      h.pricing.recordMarketWatchRun(reprice(1), { bytes: 1, run: () => undefined }),
    );
    expect(written.ok).toBe(true);
    expect(
      h.pricing.cachedAnswer({
        league: LEAGUE,
        rung0Hash: RUNG0,
        windowMs: 172_800_000,
        rulesV: 1,
        ownKey: OWN_KEY,
      }),
    ).toEqual({ ok: true, value: null });
  });
});
