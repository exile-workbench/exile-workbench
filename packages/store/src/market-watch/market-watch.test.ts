// @layer unit (in-memory SQLite migrated with every module's folders, a guarded writer over a memory archive and fake clocks). S12b R14: the pass tail and the deferral write.
import type Database from 'better-sqlite3';
import { describe, expect, it, vi } from 'vitest';
import { LeagueIdSchema, ListingIdSchema } from '@exile-workbench/contracts';
import { FakeMonoClock, FakeWallClock, fakeStoreClocks } from '../../testing/fake-clocks.ts';
import { fullSchemaFolders } from '../../testing/full-schema.ts';
import { MemoryArchive } from '../../testing/memory-archive.ts';
import { migratedMemoryDb } from '../../testing/migrated-db.ts';
import { createAppender } from '../archive/appender.ts';
import type { StoreLogger } from '../deps.ts';
import { MUTABLE_TABLES } from '../mutable-tables.ts';
import { guardWriterDb } from '../writer/guarded-db.ts';
import type { SqlOp } from '../writer/ops.ts';
import { createWriter, type Writer } from '../writer/writer.ts';
import { deferOp } from './deferrals.ts';
import { createMarketWatchStore, type PassDraft } from './market-watch.ts';

const NOW = Date.UTC(2026, 9, 31, 12, 0, 0);
const LEAGUE = LeagueIdSchema.parse('Rise of the Abyssal');
const A = ListingIdSchema.parse('listingA');
const X = ListingIdSchema.parse('listingX');

const logger = (): StoreLogger & { error: ReturnType<typeof vi.fn<StoreLogger['error']>> } => ({
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn<StoreLogger['error']>(),
});

const counts = (raw: Database.Database): unknown =>
  raw
    .prepare(
      `SELECT (SELECT count(*) FROM market_watch_runs) AS runs,
              (SELECT count(*) FROM market_vanishes) AS vanishes,
              (SELECT misses FROM market_watch_deferrals) AS misses`,
    )
    .get();

const draftOf = (): PassDraft => ({
  run: { ts: NOW, league: LEAGUE, listingId: A, kind: 'replay', status: 'ok', verdict: 'ok' },
  vanish: {
    drafts: [{ listingId: X, askAmount: 2, askCurrency: 'exalted', askChaos: 14, indexed: null }],
    modVector: '[]',
    priorCheckId: 3,
  },
});

const harness = (): { raw: Database.Database; writer: Writer; mono: FakeMonoClock } => {
  const mono = new FakeMonoClock();
  const clocks = fakeStoreClocks(new FakeWallClock(NOW), mono);
  const raw = migratedMemoryDb(fullSchemaFolders());
  const silent = logger();
  const appender = createAppender({
    fs: new MemoryArchive(mono),
    clocks,
    logger: silent,
    onResult: () => undefined,
  });
  const writer = createWriter({
    db: guardWriterDb(raw, MUTABLE_TABLES),
    appender,
    clocks,
    logger: silent,
  });
  return { raw, writer, mono };
};

describe('market-watch store', () => {
  it('passTail joins the run row, the vanish rows and the deferral reset into one step whose throw after the run row leaves none of them, and defer submits one op through the writer and answers Err on a refused write', async () => {
    const { raw, writer, mono } = harness();
    const clocks = fakeStoreClocks(new FakeWallClock(NOW), mono);
    const log = logger();
    const store = createMarketWatchStore({ writer, readDb: raw, clocks, logger: log });

    // A listing deferred once: the tail's reset clears it.
    deferOp({ league: LEAGUE, listingId: A, untilMs: NOW + 5, reason: 'thrown', nowMs: NOW }).run(
      raw,
    );
    const tail = store.passTail(draftOf());
    expect(tail.bytes).toBeGreaterThan(0);

    // The vanish insert throws after the run row: the one transaction leaves none of the tail's rows.
    const failing = new Proxy(raw, {
      get: (target, key): unknown =>
        key === 'prepare'
          ? (text: string) => {
              if (text.includes('"market_vanishes"') && text.startsWith('insert')) {
                throw new Error('disk gone');
              }
              return target.prepare(text);
            }
          : Reflect.get(target, key),
    });
    raw.exec('BEGIN');
    expect(() => {
      tail.run(failing, 10);
    }).toThrow('disk gone');
    raw.exec('ROLLBACK');
    expect(counts(raw)).toEqual({ runs: 0, vanishes: 0, misses: 1 });

    raw.exec('BEGIN');
    tail.run(raw, 10);
    raw.exec('COMMIT');
    expect(counts(raw)).toEqual({ runs: 1, vanishes: 1, misses: 0 });

    // defer: one op through the writer, committed.
    const submitted: SqlOp[] = [];
    const spying = createMarketWatchStore({
      writer: {
        ...writer,
        submit: async (op) => {
          submitted.push(op);
          return writer.submit(op);
        },
      },
      readDb: raw,
      clocks,
      logger: log,
    });
    const deferred = spying.defer({
      league: LEAGUE,
      listingId: A,
      untilMs: NOW + 77,
      reason: 'session',
    });
    await mono.advanceAsync(0);
    expect(await deferred).toEqual({ ok: true, value: undefined });
    expect(submitted.map((op) => op.kind)).toEqual(['market_watch_deferrals']);
    expect(
      raw.prepare('SELECT misses, deferred_until, reason FROM market_watch_deferrals').get(),
    ).toEqual({
      misses: 1,
      deferred_until: NOW + 77,
      reason: 'session',
    });

    const refusing = createMarketWatchStore({
      writer: {
        ...writer,
        submit: async () =>
          Promise.resolve({ ok: false, error: { code: 'store.write', detail: 'refused' } }),
      },
      readDb: raw,
      clocks,
      logger: log,
    });
    expect(
      await refusing.defer({ league: LEAGUE, listingId: A, untilMs: NOW + 1, reason: 'thrown' }),
    ).toEqual({ ok: false, error: { code: 'store.write', detail: 'refused' } });
    expect(log.error).toHaveBeenCalledTimes(1);
  });
});
