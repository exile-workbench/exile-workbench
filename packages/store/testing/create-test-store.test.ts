// @layer unit. S5 R26: every createTestStore call owns a clone of the worker's migrated buffer, the buffer itself is never written (AC49).
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { readFixture } from '@exile-workbench/config/testing';
import {
  itemHash,
  LeagueIdSchema,
  parseJson,
  PRICE_RUN_VERSION,
  QueryIdSchema,
} from '@exile-workbench/contracts';
import type { TradeArchiveRecord } from '../src/archive/types.ts';
import type { AskRecord, CachedHit } from '../src/pricing/queries.ts';
import { createTestStore, type TestStore } from './create-test-store.ts';
import { M1_FOLDERS, migratedBufferSha256 } from './migrated-db.ts';

const RUN_ID = 'run-shared';
const RUNG0 = 'rung0-ring';
const LEAGUE = LeagueIdSchema.parse('Standard');
const RUN_RING = readFixture('packages/contracts/fixtures/price/run-ring.json');
const FIRST_NOW = Date.UTC(2026, 9, 26, 12, 0, 0);
// One second later: inside the first store's 48 h window, so a shared database would answer the newer row.
const SECOND_NOW = FIRST_NOW + 1000;
const WINDOW_MS = 172_800_000;

const run = (ts: number): AskRecord => ({
  kind: 'run',
  ts,
  runId: RUN_ID,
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
  ownKey: 'own-key-k',
});

// The writer starts its batch on a 0 ms timer of the fake monotonic clock.
const record = async (test: TestStore): Promise<unknown> => {
  const written = test.store.pricing.recordAsk(run(test.wall.nowMs()));
  await test.mono.advanceAsync(0);
  return written;
};

const FetchWrapperSchema = z.looseObject({ body: z.string() });
const FetchBodySchema = z.looseObject({ result: z.array(z.unknown()) });

/** A fetch line whose answer holds the recorded fixture's first `rows` entries. */
const fetchRecord = (rows: number, ts: number): TradeArchiveRecord => {
  const wrapper = parseJson(
    readFixture('packages/contracts/fixtures/trade2/f/fetch-securable.json'),
    FetchWrapperSchema,
    'fetch-securable wrapper',
  );
  const answer = wrapper.ok
    ? parseJson(wrapper.value.body, FetchBodySchema, 'Trade2FetchAnswer')
    : null;
  if (answer?.ok !== true) {
    throw new Error('the fixture answer does not parse');
  }
  const body = JSON.stringify({ ...answer.value, result: answer.value.result.slice(0, rows) });
  return {
    v: 1,
    id: 'line-reads',
    ts,
    durationMs: 1,
    game: 'poe2',
    kind: 'fetch',
    identity: 'identity-1',
    priority: 'click',
    origin: 'test',
    league: LEAGUE,
    queryId: QueryIdSchema.parse('q-reads'),
    parentId: null,
    chunk: { index: 0, of: 1 },
    method: 'GET',
    url: 'https://example.invalid/api/trade2/fetch/x',
    requestHeaders: { accept: 'application/json', 'user-agent': 'test' },
    requestBody: null,
    status: 200,
    responseHeaders: {},
    body,
    bodyBase64: null,
    bodyBytes: Buffer.byteLength(body, 'utf8'),
    outcome: 'ok',
  };
};

const cached = (test: TestStore): CachedHit | null => {
  const hit = test.store.pricing.cachedAnswer({
    league: LEAGUE,
    rung0Hash: RUNG0,
    windowMs: WINDOW_MS,
    rulesV: 1,
    ownKey: 'own-key-k',
  });
  if (!hit.ok) {
    throw new Error(hit.error.detail);
  }
  return hit.value;
};

describe('create test store', () => {
  it("two stores writing the same run_id never see each other's row and the shared buffer sha256 is unchanged after both", async () => {
    const first = createTestStore({ folders: M1_FOLDERS, now: FIRST_NOW });
    const before = migratedBufferSha256(M1_FOLDERS);
    expect(before).toMatch(/^[0-9a-f]{64}$/);
    const second = createTestStore({ folders: M1_FOLDERS, now: SECOND_NOW, mono: 5 });
    expect(second.mono.monoMs()).toBe(5);

    expect(await record(first)).toEqual({ ok: true, value: { rowId: 1 } });
    expect(await record(second)).toEqual({ ok: true, value: { rowId: 1 } });

    expect(cached(first)).toMatchObject({ rowId: 1, ts: FIRST_NOW, fromMemory: false });
    expect(cached(second)).toMatchObject({ rowId: 1, ts: SECOND_NOW, fromMemory: false });
    await first.store.close();
    await second.store.close();
    expect(migratedBufferSha256(M1_FOLDERS)).toBe(before);
  });

  it('settingsSchemas reach the store: an update of a known section commits, an unknown section refuses', async () => {
    const test = createTestStore({
      folders: M1_FOLDERS,
      settingsSchemas: { price: z.strictObject({ windowH: z.int().exactOptional() }) },
    });

    const updated = await test.store.settings.update('price', { windowH: 24 });
    const unknown = await test.store.settings.update('nobody', {});

    expect(updated).toMatchObject({ ok: true, value: { v: 1, price: { windowH: 24 } } });
    expect(test.store.settings.read()).toMatchObject({ price: { windowH: 24 } });
    expect(unknown.ok).toBe(false);
    await test.store.close();
  });

  it('a read that takes 1001 ms on the fake monotonic clock raises health().longReads by 1 (AC48)', async () => {
    const test = createTestStore({ folders: M1_FOLDERS });
    let calls = 0;
    const slow = vi.spyOn(test.mono, 'monoMs').mockImplementation(() => {
      calls += 1;
      return calls * 1001;
    });

    test.store.meta.get('bank_snapshot:slow');
    slow.mockRestore();

    expect(test.store.health().longReads).toBe(1);
    await test.store.close();
  });

  it('reads.run on createTestStore runs on the memory database with no worker thread started', async () => {
    const test = createTestStore({ folders: M1_FOLDERS });
    const appended = await test.store.archive.append(
      fetchRecord(3, test.wall.nowMs()),
      new AbortController().signal,
    );
    expect(appended.ok).toBe(true);
    await test.mono.advanceAsync(0);

    // A unit test throws on `new Worker` (unit-layer guard): an answer means the read ran in this thread.
    const counts = await test.store.reads.run('rebuild.countsByFile', {
      table: 'listing_snapshots',
    });
    const unknown = await test.store.reads.run('nobody.reads', {});

    expect(counts).toEqual({
      ok: true,
      value: [{ file: 'trade2-fetch/2026-10-26.jsonl', rows: 3 }],
    });
    expect(unknown).toMatchObject({ ok: false, error: { code: 'store.read' } });
    await test.store.close();
  });
});
