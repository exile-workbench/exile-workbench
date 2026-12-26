// @layer unit. S5 R13, R14, R16: one price_checks row per ask, the PriceRun kept byte-equal and whole, the cache read before held answers.
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { readFixture } from '@exile-workbench/config/testing';
import {
  itemHash,
  LeagueIdSchema,
  parseJson,
  PRICE_RUN_VERSION,
  PriceRunSchema,
} from '@exile-workbench/contracts';
import { FakeMonoClock, FakeWallClock, fakeStoreClocks } from '../../testing/fake-clocks.ts';
import { MemoryArchive } from '../../testing/memory-archive.ts';
import { M1_FOLDERS, migratedMemoryDb } from '../../testing/migrated-db.ts';
import { createAppender } from '../archive/appender.ts';
import type { StoreLogger } from '../deps.ts';
import { createWriter } from '../writer/writer.ts';
import { createPricing, type Pricing } from './pricing.ts';
import type { AskRecord, CachedQuery } from './queries.ts';

const NOW = Date.UTC(2026, 9, 26, 12, 0, 0);
const LEAGUE = LeagueIdSchema.parse('Forbidden Rites');
const RUNG0 = 'rung0-ring';
const OWN_KEY = 'own-key-k';
const QUERY: CachedQuery = {
  league: LEAGUE,
  rung0Hash: RUNG0,
  windowMs: 172_800_000,
  rulesV: 1,
  ownKey: OWN_KEY,
} as const;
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

type Harness = {
  readonly db: ReturnType<typeof migratedMemoryDb>;
  readonly pricing: Pricing;
  readonly record: (rec: AskRecord) => ReturnType<Pricing['recordAsk']>;
};

const harness = (
  options: {
    readonly failing?: boolean;
    readonly readDb?: Harness['db'];
    readonly timed?: <T>(name: string, read: () => T) => T;
  } = {},
): Harness => {
  const mono = new FakeMonoClock();
  const clocks = fakeStoreClocks(new FakeWallClock(NOW), mono);
  const db = migratedMemoryDb(M1_FOLDERS);
  const appender = createAppender({
    fs: new MemoryArchive(mono),
    clocks,
    logger: silent,
    onResult: () => undefined,
  });
  const fault = (): string | null => (options.failing === true ? 'SQLITE_FULL' : null);
  const writer = createWriter({ db, appender, clocks, logger: silent, fault });
  const pricing = createPricing({
    writer,
    readDb: options.readDb ?? db,
    clocks,
    ...(options.timed === undefined ? {} : { timed: options.timed }),
  });
  return {
    db,
    pricing,
    record: async (rec) => {
      const result = pricing.recordAsk(rec);
      await mono.advanceAsync(0);
      return result;
    },
  };
};

const RowSchema = z.object({
  id: z.number(),
  kind: z.string(),
  replay_of: z.number().nullable(),
  league: z.string().nullable(),
  category: z.string().nullable(),
  answer: z.string().nullable(),
  answer_v: z.number().nullable(),
  searches: z.number(),
  fetches: z.number(),
});

const rows = (db: Harness['db']): z.infer<typeof RowSchema>[] =>
  z.array(RowSchema).parse(db.prepare('SELECT * FROM price_checks ORDER BY id').all());

describe('pricing store', () => {
  it('a recordAsk while a paid answer is held times its committed-row read as pricing.pruneCommitted (R25)', async () => {
    const names: string[] = [];
    const h = harness({
      timed: (name, read) => {
        names.push(name);
        return read();
      },
    });

    const first = h.pricing.recordAsk(ask({}));
    const second = h.record(ask({ ts: NOW + 1 }));

    expect((await Promise.all([first, second])).every((result) => result.ok)).toBe(true);
    expect(names).toEqual(['pricing.pruneCommitted']);
  });

  it('a run, a replay, a refusal and a hang-up give 4 rows with replay_of naming the run, a byte-equal run answer, the hang-up spend and steps kept and a NULL answer on a refusal that spent nothing', async () => {
    const h = harness();
    const run = await h.record(ask({}));
    expect(run).toEqual({ ok: true, value: { rowId: 1 } });
    if (!run.ok) {
      return;
    }
    const hangUpAnswer = '{"steps":[{"kind":"search","n":1},{"kind":"search","n":2}]}';
    const others = [
      await h.record(
        ask({
          kind: 'replay',
          replayOf: run.value.rowId,
          answer: null,
          answerV: null,
          searches: 0,
          fetches: 0,
        }),
      ),
      await h.record(
        ask({
          kind: 'refused',
          runId: null,
          status: null,
          answer: null,
          answerV: null,
          refusal: 'league unknown',
          searches: 0,
          fetches: 0,
        }),
      ),
      await h.record(
        ask({
          kind: 'hung_up',
          status: null,
          answer: hangUpAnswer,
          answerV: null,
          searches: 2,
          fetches: 0,
        }),
      ),
    ];
    expect(others).toEqual([2, 3, 4].map((rowId) => ({ ok: true, value: { rowId } })));

    const [runRow, replayRow, refusedRow, hangUpRow] = rows(h.db);
    expect(rows(h.db)).toHaveLength(4);
    expect(runRow).toMatchObject({ kind: 'run', answer: RUN_RING, answer_v: PRICE_RUN_VERSION });
    expect(replayRow).toMatchObject({ kind: 'replay', replay_of: 1, answer: null });
    expect(refusedRow).toMatchObject({ kind: 'refused', answer: null, searches: 0, fetches: 0 });
    expect(hangUpRow).toMatchObject({
      kind: 'hung_up',
      answer: hangUpAnswer,
      searches: 2,
      fetches: 0,
    });
  });

  it('price/run-ring.json recorded as a run reads back passing the PriceRun schema with rungs, steps, listings and outliers deep-equal', async () => {
    const h = harness();
    expect(await h.record(ask({}))).toEqual({ ok: true, value: { rowId: 1 } });

    const [row] = rows(h.db);
    expect(row).toMatchObject({ league: 'Forbidden Rites', category: 'ring', answer_v: 1 });
    const stored = parseJson(row?.answer ?? '', PriceRunSchema, 'PriceRun');
    expect(stored.ok).toBe(true);
    if (!stored.ok) {
      return;
    }
    const input = parseJson(
      RUN_RING,
      z.object({
        rungs: z.array(z.unknown()),
        steps: z.array(z.unknown()),
        listings: z.array(z.unknown()),
        outliers: z.array(z.unknown()),
      }),
      'run-ring.json',
    );
    if (!input.ok) {
      throw new Error(JSON.stringify(input.error));
    }
    expect(input.value.rungs.length).toBeGreaterThan(0);
    expect(stored.value.rungs).toEqual(input.value.rungs);
    expect(stored.value.steps).toEqual(input.value.steps);
    expect(stored.value.listings).toEqual(input.value.listings);
    expect(stored.value.outliers).toEqual(input.value.outliers);
  });

  it('cachedAnswer answers the newer of the stored row and the held answer', async () => {
    const h = harness();
    expect(await h.record(ask({ ts: NOW - 1000, answer: '{"row":true}' }))).toMatchObject({
      ok: true,
    });
    expect(h.pricing.cachedAnswer(QUERY)).toMatchObject({
      ok: true,
      value: { rowId: 1, answer: '{"row":true}', fromMemory: false },
    });

    const failing = harness({ failing: true, readDb: h.db });
    await failing.record(ask({ ts: NOW - 500, answer: '{"held":true}' }));
    expect(failing.pricing.cachedAnswer(QUERY)).toMatchObject({
      ok: true,
      value: { answer: '{"held":true}', fromMemory: true },
    });
  });

  it('a read error answers Err even while a held answer waits for the question', async () => {
    const readDb = migratedMemoryDb(M1_FOLDERS);
    const h = harness({ failing: true, readDb });
    expect(await h.record(ask({}))).toMatchObject({ ok: false, error: { code: 'store.write' } });
    readDb.close();

    expect(h.pricing.cachedAnswer(QUERY)).toMatchObject({
      ok: false,
      error: { code: 'store.read' },
    });
  });

  it('a run recorded with version 1 and key K hits an ask of version 1 and key K, misses one of version 2 or key K-prime, a row with NULL rules_v or own_key never hits, and a held answer follows the same three rules', async () => {
    const hitOf = (p: Pricing, q: Partial<CachedQuery>): unknown => {
      const read = p.cachedAnswer({ ...QUERY, ...q });
      return read.ok ? read.value : read.error;
    };
    const stored = harness();
    expect(await stored.record(ask({}))).toMatchObject({ ok: true });
    expect(hitOf(stored.pricing, {})).toMatchObject({ fromMemory: false });
    expect(hitOf(stored.pricing, { rulesV: 2 })).toBeNull();
    expect(hitOf(stored.pricing, { ownKey: 'own-key-k-prime' })).toBeNull();

    const unkeyed = harness();
    await unkeyed.record(ask({ rulesV: null }));
    await unkeyed.record(ask({ ownKey: null }));
    expect(hitOf(unkeyed.pricing, {})).toBeNull();

    // Held answers: the failing writer keeps each paid answer in memory, never a row.
    const held = harness({ failing: true, readDb: migratedMemoryDb(M1_FOLDERS) });
    await held.record(ask({}));
    expect(hitOf(held.pricing, {})).toMatchObject({ fromMemory: true });
    expect(hitOf(held.pricing, { rulesV: 2 })).toBeNull();
    expect(hitOf(held.pricing, { ownKey: 'own-key-k-prime' })).toBeNull();
    // One ask per failing writer: its op holds the queue while it retries.
    for (const unset of [{ rulesV: null }, { ownKey: null }]) {
      const heldUnkeyed = harness({ failing: true, readDb: migratedMemoryDb(M1_FOLDERS) });
      await heldUnkeyed.record(ask(unset));
      expect(hitOf(heldUnkeyed.pricing, {})).toBeNull();
    }
  });

  it('a run of one item in league L hits an ask in L and misses the same item asked in another league, stored row and held answer alike', async () => {
    const other = LeagueIdSchema.parse('Standard');
    const hitOf = (p: Pricing, league: CachedQuery['league']): unknown => {
      const read = p.cachedAnswer({ ...QUERY, league });
      return read.ok ? read.value : read.error;
    };
    const stored = harness();
    expect(await stored.record(ask({}))).toMatchObject({ ok: true });
    expect(hitOf(stored.pricing, LEAGUE)).toMatchObject({ fromMemory: false });
    expect(hitOf(stored.pricing, other)).toBeNull();

    const held = harness({ failing: true, readDb: migratedMemoryDb(M1_FOLDERS) });
    await held.record(ask({}));
    expect(hitOf(held.pricing, LEAGUE)).toMatchObject({ fromMemory: true });
    expect(hitOf(held.pricing, other)).toBeNull();
  });
});
