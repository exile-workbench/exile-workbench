// @layer unit. S5 R15: a paid run answer is served from memory while its op waits or after R7 refused it, 50 at most, dropped at its commit.
import { describe, expect, it } from 'vitest';
import { itemHash, LeagueIdSchema } from '@exile-workbench/contracts';
import { FakeMonoClock, FakeWallClock, fakeStoreClocks } from '../../testing/fake-clocks.ts';
import { MemoryArchive } from '../../testing/memory-archive.ts';
import { M1_FOLDERS, migratedMemoryDb } from '../../testing/migrated-db.ts';
import { createAppender } from '../archive/appender.ts';
import type { StoreLogger } from '../deps.ts';
import { RETRY_MS } from '../writer/outage.ts';
import { createWriter, type Writer } from '../writer/writer.ts';
import { createPricing, type Pricing } from './pricing.ts';
import type { AskRecord, CachedQuery } from './queries.ts';

const NOW = Date.UTC(2026, 9, 26, 12, 0, 0);
const WINDOW_MS = 172_800_000;
const OWN_KEY = 'own-key-k';
const LEAGUE = LeagueIdSchema.parse('Rise of the Abyssal');
const silent = {
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
} as const satisfies StoreLogger;

const question = (rung0Hash: string): CachedQuery => ({
  league: LEAGUE,
  rung0Hash,
  windowMs: WINDOW_MS,
  rulesV: 1,
  ownKey: OWN_KEY,
});

const paidRun = (rung0Hash: string, overrides: Partial<AskRecord> = {}): AskRecord => ({
  kind: 'run',
  ts: NOW,
  runId: `run-${rung0Hash}`,
  replayOf: null,
  league: LEAGUE,
  origin: 'panel',
  itemHash: itemHash(`item ${rung0Hash}`),
  itemText: `item ${rung0Hash}`,
  rung0Hash,
  category: 'ring',
  status: 'ok',
  answer: `{"runId":"run-${rung0Hash}"}`,
  answerV: 1,
  refusal: null,
  searches: 1,
  fetches: 1,
  rulesV: 1,
  ownKey: OWN_KEY,
  ...overrides,
});

type Harness = {
  readonly mono: FakeMonoClock;
  readonly writer: Writer;
  readonly pricing: Pricing;
  readonly db: ReturnType<typeof migratedMemoryDb>;
};

/** `failing(n)` is the fake disk: true makes batch attempt `n` (from 1) fail with SQLITE_FULL. */
const harness = (failing: (attempt: number) => boolean): Harness => {
  const wall = new FakeWallClock(NOW);
  const mono = new FakeMonoClock();
  const clocks = fakeStoreClocks(wall, mono);
  const db = migratedMemoryDb(M1_FOLDERS);
  const appender = createAppender({
    fs: new MemoryArchive(mono),
    clocks,
    logger: silent,
    onResult: () => undefined,
  });
  let attempts = 0;
  const fault = (): string | null => {
    attempts += 1;
    return failing(attempts) ? 'SQLITE_FULL' : null;
  };
  const writer = createWriter({ db, appender, clocks, logger: silent, fault });
  return { mono, writer, db, pricing: createPricing({ writer, readDb: db, clocks }) };
};

/** Records every ask and lets the writer's first attempt run. */
const recordAll = async (h: Harness, recs: readonly AskRecord[]): Promise<unknown[]> => {
  const results = recs.map(async (rec) => h.pricing.recordAsk(rec));
  await h.mono.advanceAsync(0);
  return Promise.all(results);
};

describe('memory hits', () => {
  it('a paid run queued behind a failing disk hits with fromMemory true, a no-market or unpaid run misses and with 50 newer paid runs waiting the oldest misses', async () => {
    const h = harness(() => true);
    const answer = '{ "runId": "paid",  "kept": "byte for byte" }';
    const results = await recordAll(h, [
      paidRun('paid', { answer }),
      paidRun('no-market', { status: 'no-market' }),
      paidRun('unpaid', { searches: 0, fetches: 0 }),
    ]);

    for (const result of results) {
      expect(result).toMatchObject({ ok: false, error: { code: 'store.write' } });
    }
    expect(h.writer.state().queued).toBe(3);
    expect(h.pricing.cachedAnswer(question('paid'))).toEqual({
      ok: true,
      // D4: a held answer has no row, so a replay of it records replayOf null.
      value: {
        rowId: null,
        ts: NOW,
        answer,
        answerV: 1,
        status: 'ok',
        fromMemory: true,
        origin: 'panel',
      },
    });
    expect(h.pricing.cachedAnswer(question('no-market'))).toEqual({ ok: true, value: null });
    expect(h.pricing.cachedAnswer(question('unpaid'))).toEqual({ ok: true, value: null });

    // Queued behind the pending retry: these settle only at that retry, their answers are held now.
    const newer = Array.from({ length: 50 }, async (_, i) =>
      h.pricing.recordAsk(paidRun(`newer-${String(i)}`)),
    );
    await h.mono.advanceAsync(0);
    expect(h.writer.state().queued).toBe(53);
    expect(h.pricing.cachedAnswer(question('paid'))).toEqual({ ok: true, value: null });
    expect(h.pricing.cachedAnswer(question('newer-0'))).toMatchObject({
      ok: true,
      value: { fromMemory: true },
    });
    expect(h.pricing.cachedAnswer(question('newer-49'))).toMatchObject({
      ok: true,
      value: { fromMemory: true },
    });

    // Their first attempt is the retry: each settles Err there and stays queued (R13).
    await h.mono.advanceAsync(RETRY_MS);
    for (const result of await Promise.all(newer)) {
      expect(result).toMatchObject({ ok: false, error: { code: 'store.write' } });
    }
    expect(h.writer.state().queued).toBe(53);
  });

  it('a held answer leaves at its commit, so a deleted row is no longer served', async () => {
    const h = harness((attempt) => attempt === 1);
    const [result] = await recordAll(h, [paidRun('paid')]);
    expect(result).toMatchObject({ ok: false });

    await h.mono.advanceAsync(RETRY_MS);
    await h.writer.drain();
    expect(h.pricing.cachedAnswer(question('paid'))).toMatchObject({
      ok: true,
      value: { rowId: 1, fromMemory: false },
    });

    h.db.exec('DELETE FROM price_checks');
    expect(h.pricing.cachedAnswer(question('paid'))).toEqual({ ok: true, value: null });
  });

  it('a paid run the database refuses (R7) stays served from memory', async () => {
    const h = harness(() => false);
    // STRICT refuses a REAL in an INTEGER column: SQLITE_CONSTRAINT_DATATYPE, class reject.
    const [result] = await recordAll(h, [paidRun('refused', { searches: 1.5 })]);
    await h.writer.drain();

    expect(result).toMatchObject({ ok: false, error: { code: 'store.write' } });
    expect(h.writer.state().refusedOps).toBe(1);
    expect(h.pricing.cachedAnswer(question('refused'))).toMatchObject({
      ok: true,
      value: { fromMemory: true },
    });
  });

  it('a held answer older than the window or over 60 s ahead of now misses', async () => {
    const h = harness(() => true);
    await recordAll(h, [
      paidRun('old', { ts: NOW - WINDOW_MS - 1 }),
      paidRun('ahead', { ts: NOW + 60_001 }),
      paidRun('edge', { ts: NOW + 60_000 }),
    ]);

    expect(h.pricing.cachedAnswer(question('old'))).toEqual({ ok: true, value: null });
    expect(h.pricing.cachedAnswer(question('ahead'))).toEqual({ ok: true, value: null });
    expect(h.pricing.cachedAnswer(question('edge'))).toMatchObject({
      ok: true,
      value: { fromMemory: true },
    });
  });
});
