// @layer unit. S13 R2, R15a, R16, R18, R41, AC45: the liquidity store over the real writer on a guarded full-schema database.
import type Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import type { Result } from '@exile-workbench/contracts';
import { FakeMonoClock, FakeWallClock, fakeStoreClocks } from '../../testing/fake-clocks.ts';
import { fullSchemaDb } from '../../testing/full-schema.ts';
import { MemoryArchive } from '../../testing/memory-archive.ts';
import { createAppender } from '../archive/appender.ts';
import type { StoreLogger } from '../deps.ts';
import type { StoreWriteError } from '../errors.ts';
import { MUTABLE_TABLES, type MutableTable } from '../mutable-tables.ts';
import { wrapReadConnection } from '../read-conn.ts';
import { guardWriterDb } from '../writer/guarded-db.ts';
import { createWriter, type Writer } from '../writer/writer.ts';
import type { LearnRun, StoreLearner } from './learn-op.ts';
import { createLiquidityStore, type LiquidityStore } from './liquidity-store.ts';
import type { ParseRun } from './rebuild-op.ts';

const NOW = 1_800_000_000_000;

const refusedBeforeTheOp = async (
  code: 'store.queue_full' | 'store.write',
): Promise<Result<never, StoreWriteError>> => {
  await Promise.resolve();
  return { ok: false, error: { code, detail: 'refused before the op ran' } };
};

const silent = {
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
} as const satisfies StoreLogger;

const accepting = {
  keyOf: (rung) => (rung.droppedId === '' ? null : rung.droppedId),
  learn: (input, rung) => {
    const ratio = (rung.totalAfter + 1) / (rung.totalBefore + 1);
    return { kind: 'accept', ratio, row: { ewma: ratio, samples: (input.row?.samples ?? 0) + 1 } };
  },
} as const satisfies StoreLearner;

const parseRun: ParseRun = (row) => ({
  kind: 'consume',
  entry: { checkId: row.id, kind: 'skipped', detail: 'test' },
});

const RUN = {
  checkId: 5,
  ts: NOW - 1000,
  league: 'L',
  category: 'Ring',
  rungs: [{ droppedId: 'a', totalBefore: 1, totalAfter: 3 }],
} as const satisfies LearnRun;

type Harness = {
  readonly raw: Database.Database;
  readonly store: LiquidityStore;
  readonly writer: Writer;
  readonly submits: string[];
  readonly wall: FakeWallClock;
  readonly settle: <T>(pending: Promise<T>) => Promise<T>;
};

const harness = (
  opts: {
    readonly list?: readonly MutableTable[];
    readonly commitFault?: (attempt: number) => string | null;
    readonly writer?: Pick<Writer, 'submit' | 'submitDurable'>;
  } = {},
): Harness => {
  const mono = new FakeMonoClock();
  const wall = new FakeWallClock(NOW);
  const clocks = fakeStoreClocks(wall, mono);
  const archive = new MemoryArchive(mono);
  const raw = fullSchemaDb();
  const appender = createAppender({
    fs: archive,
    clocks,
    logger: silent,
    onResult: () => undefined,
  });
  const writer = createWriter({
    db: guardWriterDb(raw, opts.list ?? MUTABLE_TABLES),
    appender,
    clocks,
    logger: silent,
    ...(opts.commitFault === undefined ? {} : { commitFault: opts.commitFault }),
  });
  const submits: string[] = [];
  const inner = opts.writer ?? writer;
  const counting: Pick<Writer, 'submit' | 'submitDurable'> = {
    submit: async (op) => {
      submits.push(`submit ${op.kind}`);
      return inner.submit(op);
    },
    submitDurable: async (op) => {
      submits.push(`durable ${op.kind}`);
      return inner.submitDurable(op);
    },
  };
  const store = createLiquidityStore({
    writer: counting,
    readDb: wrapReadConnection(raw, clocks, silent),
    archiveFs: archive,
    clocks,
    yieldMacrotask: async () => {
      await Promise.resolve();
    },
  });
  const settle = async <T>(pending: Promise<T>): Promise<T> => {
    const state = { done: false };
    const watched = pending.finally(() => {
      state.done = true;
    });
    for (let i = 0; i < 50 && !state.done; i += 1) {
      await mono.advanceAsync(10);
    }
    return watched;
  };
  return { raw, store, writer, submits, wall, settle };
};

describe('liquidity store', () => {
  it('learn answers kind op for a run whose op threw (a StatementRefused and a constraint failure), kind retry for store.queue_full and a halted writer, and Ok with the report after commit', async () => {
    const ok = harness();
    expect(await ok.settle(ok.store.learn(RUN, { gen: 1, learner: accepting }))).toMatchObject({
      ok: true,
      value: { kind: 'learned', rungs: 1, samples: 1 },
    });

    const refused = harness({
      list: MUTABLE_TABLES.filter((entry) => entry.table !== 'mod_liquidity'),
    });
    expect(
      await refused.settle(refused.store.learn(RUN, { gen: 1, learner: accepting })),
    ).toMatchObject({
      ok: false,
      error: { kind: 'op' },
    });

    const nan: StoreLearner = {
      ...accepting,
      learn: () => ({ kind: 'reject', ratio: Number.NaN, median: 1, run: 1 }),
    };
    const constraint = harness();
    expect(
      await constraint.settle(constraint.store.learn(RUN, { gen: 1, learner: nan })),
    ).toMatchObject({
      ok: false,
      error: { kind: 'op' },
    });

    for (const code of ['store.queue_full', 'store.write'] as const) {
      const refusing: Pick<Writer, 'submit' | 'submitDurable'> = {
        submit: async () => refusedBeforeTheOp(code),
        submitDurable: async () => refusedBeforeTheOp(code),
      };
      const h = harness({ writer: refusing });
      expect(await h.store.learn(RUN, { gen: 1, learner: accepting })).toEqual({
        ok: false,
        error: { kind: 'retry', code, detail: 'refused before the op ran' },
      });
    }
  });

  it('a rebuild whose commit the test fault hook fails with SQLITE_FULL answers retry at once with nothing committed and the previous generation current, and is never retried', async () => {
    const commits: number[] = [];
    const h = harness({
      commitFault: (attempt) => {
        commits.push(attempt);
        return 'SQLITE_FULL';
      },
    });
    const answer = await h.settle(h.store.rebuild({ learner: accepting, parseRun }));

    expect(answer).toMatchObject({ ok: false, error: { kind: 'retry', code: 'store.write' } });
    expect(commits).toEqual([1]);
    expect(h.raw.prepare('SELECT COUNT(*) AS "n" FROM "liquidity_runs"').get()).toEqual({ n: 0 });
    expect(h.store.progress()).toEqual({
      ok: true,
      value: { gen: 1, lastCheckId: 0, unreadable: 0 },
    });
  });

  it("every write of learn, consume and rebuild goes through the Store's writer and none runs after close", async () => {
    const h = harness();
    await h.settle(h.store.learn(RUN, { gen: 1, learner: accepting }));
    await h.settle(h.store.consume({ gen: 1, checkId: 6, kind: 'unreadable', detail: 'x' }));
    await h.settle(h.store.rebuild({ learner: accepting, parseRun }));
    expect(h.submits).toEqual([
      'submit liquidity.learn',
      'submit liquidity.consume',
      'durable liquidity.rebuild',
    ]);

    h.writer.halt({ code: 'store.write', detail: 'the store is closed' });
    const after = await h.settle(
      h.store.learn({ ...RUN, checkId: 9 }, { gen: 2, learner: accepting }),
    );
    expect(after).toMatchObject({ ok: false, error: { kind: 'retry', code: 'store.write' } });
    expect(
      h.raw.prepare('SELECT COUNT(*) AS "n" FROM "liquidity_runs" WHERE "check_id" = 9').get(),
    ).toEqual({ n: 0 });
  });

  it("a wall clock stepped back 2 h between two learns keeps each sample's ts at its run's ts, takes learned_at and the run row's at from the clock as given, and learns both runs once in id order with the second seeing the first", async () => {
    const h = harness();
    const back = NOW - 2 * 3_600_000;
    await h.settle(h.store.learn(RUN, { gen: 1, learner: accepting }));
    h.wall.advance(-2 * 3_600_000);
    const second = { ...RUN, checkId: 6, ts: RUN.ts - 2 * 3_600_000 };
    await h.settle(h.store.learn(second, { gen: 1, learner: accepting }));

    expect(
      h.raw
        .prepare(
          'SELECT "check_id", "ts", "learned_at" FROM "liquidity_samples" WHERE "gen" = 1 ORDER BY "id"',
        )
        .all(),
    ).toEqual([
      { check_id: 5, ts: RUN.ts, learned_at: NOW },
      { check_id: 6, ts: second.ts, learned_at: back },
    ]);
    expect(
      h.raw
        .prepare(
          'SELECT "check_id", "kind", "at" FROM "liquidity_runs" WHERE "gen" = 1 ORDER BY "id"',
        )
        .all(),
    ).toEqual([
      { check_id: 5, kind: 'learned', at: NOW },
      { check_id: 6, kind: 'learned', at: back },
    ]);
    // The drain's cursor is the largest consumed check id, never a time: the step back hides no run.
    expect(h.store.progress()).toEqual({
      ok: true,
      value: { gen: 1, lastCheckId: 6, unreadable: 0 },
    });
    expect(h.store.view('L', 'Ring')).toEqual({
      ok: true,
      value: new Map([['a', { ewma: 2, samples: 2 }]]),
    });
  });

  it('learn writes the generation progress names and view reads only mod_liquidity', async () => {
    const h = harness();
    await h.settle(h.store.learn(RUN, { gen: 2, learner: accepting }));

    expect(h.store.progress()).toEqual({
      ok: true,
      value: { gen: 2, lastCheckId: 5, unreadable: 0 },
    });
    expect(h.store.view('L', 'Ring')).toEqual({
      ok: true,
      value: new Map([['a', { ewma: 2, samples: 1 }]]),
    });
    expect(h.store.view('L', 'Amulet')).toEqual({ ok: true, value: new Map() });
  });
});
