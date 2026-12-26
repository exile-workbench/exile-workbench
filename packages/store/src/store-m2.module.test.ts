// @layer module. S9 R22, R29, R30, AC30, AC39, AC40: the assembled store over temp data folders, its read pool on real worker threads, the tail repair after an unclean open.
// eslint-disable-next-line no-restricted-imports -- the tests build temp data folders, copy a state file and remove them (S9 constraints)
import {
  cpSync,
  copyFileSync,
  existsSync,
  mkdtempSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
// eslint-disable-next-line no-restricted-imports -- the test clock fires its short timers on a real macrotask
import { setImmediate as onMacrotask } from 'node:timers';
// eslint-disable-next-line no-restricted-imports -- settleTurns lets the paced repair run on real macrotasks
import { setImmediate as nextMacrotask } from 'node:timers/promises';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { readFixture } from '@exile-workbench/config/testing';
import { LeagueIdSchema, parseJson, QueryIdSchema } from '@exile-workbench/contracts';
import { fullSchemaFolders } from '../testing/full-schema.ts';
import { realMacrotask } from '../testing/real-macrotask.ts';
import type { TradeArchiveRecord } from './archive/types.ts';
import type { StoreClocks, StoreLogger } from './deps.ts';
import { openStore, type Store, type StoreOpenOptions } from './open.ts';
import type { QuickCheckRun } from './quick-check.ts';
import { listingSnapshotsDeriver } from './trade/deriver.ts';

const FIXTURE = 'packages/contracts/fixtures/trade2/f/fetch-securable.json';
const NOON_26 = Date.UTC(2026, 9, 26, 12, 0, 0);
const NOON_27 = Date.UTC(2026, 9, 27, 12, 0, 0);
const DAY_26 = 'trade2-fetch/2026-10-26.jsonl';
const DAY_27 = 'trade2-fetch/2026-10-27.jsonl';
const LEAGUE = LeagueIdSchema.parse('Rise of the Abyssal');
const QUERY = QueryIdSchema.parse('q-tail');
// Timers this long (deadlines, the pool's drain, the size refresh) wait for `advance`.
const HELD_TIMER_MS = 1000;
// Waits are bounded in real time: the archive reads run on libuv's thread pool, so no count of macrotasks bounds them.
const WAIT_MS = 10_000;
// A test chains several waits, so its own bound sits above vitest's 5000 ms default.
const TEST_TIMEOUT_MS = 30_000;

type LogLine = { readonly obj: object; readonly msg: string };

type TestClocks = StoreClocks & {
  readonly setWall: (ms: number) => void;
  /** Fires every held timer due within `ms` of monotonic time from now. */
  readonly advance: (ms: number) => void;
};

// Short timers fire on the next macrotask, moving monotonic time; long ones wait for `advance`.
const testClocks = (): TestClocks => {
  const state = { wall: NOON_26, now: 0 };
  const held = new Set<{ readonly due: number; readonly fn: () => void }>();
  return {
    nowMs: () => state.wall,
    monoMs: () => state.now,
    yieldMacrotask: realMacrotask,
    setTimeout: (fn, ms) => {
      if (ms >= HELD_TIMER_MS) {
        const timer = { due: state.now + ms, fn };
        held.add(timer);
        return () => {
          held.delete(timer);
        };
      }
      const timer = { live: true };
      state.now += ms;
      onMacrotask(() => {
        if (timer.live) {
          fn();
        }
      });
      return () => {
        timer.live = false;
      };
    },
    setWall: (ms) => {
      state.wall = ms;
    },
    advance: (ms) => {
      const target = state.now + ms;
      for (const timer of [...held]
        .filter((t) => t.due <= target)
        .toSorted((a, b) => a.due - b.due)) {
        held.delete(timer);
        state.now = Math.max(state.now, timer.due);
        timer.fn();
      }
      state.now = Math.max(state.now, target);
    },
  };
};

const recorder = (): { readonly logger: StoreLogger; readonly lines: LogLine[] } => {
  const lines: LogLine[] = [];
  return {
    lines,
    logger: {
      info: (obj, msg) => lines.push({ obj, msg }),
      warn: (obj, msg) => lines.push({ obj, msg }),
      error: (obj, msg) => lines.push({ obj, msg }),
    },
  };
};

const WrapperSchema = z.looseObject({ body: z.string() });
const BodySchema = z.looseObject({ result: z.array(z.unknown()) });

/** A fetch line whose answer holds the recorded fixture's first `rows` entries. */
const fetchRecord = (id: string, rows: number, ts: number): TradeArchiveRecord => {
  const wrapper = parseJson(readFixture(FIXTURE), WrapperSchema, 'fetch-securable wrapper');
  const answer = wrapper.ok ? parseJson(wrapper.value.body, BodySchema, 'Trade2FetchAnswer') : null;
  if (answer?.ok !== true) {
    throw new Error('the fixture answer does not parse');
  }
  const body = JSON.stringify({ ...answer.value, result: answer.value.result.slice(0, rows) });
  return {
    v: 1,
    id,
    ts,
    durationMs: 120,
    game: 'poe2',
    kind: 'fetch',
    identity: 'identity-1',
    priority: 'click',
    origin: 'test',
    league: LEAGUE,
    queryId: QUERY,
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

const stateFile = (dataDir: string): string => join(dataDir, 'state-poe2.db');

/** Rows of listing_snapshots per archive file, read on a connection of its own. */
const rowsByFile = (dataDir: string): Record<string, number> => {
  const db = new Database(stateFile(dataDir), { readonly: true, fileMustExist: true });
  try {
    const rows = db
      .prepare(
        'SELECT archive_file AS file, count(*) AS n FROM listing_snapshots GROUP BY archive_file',
      )
      .all();
    return Object.fromEntries(
      z
        .array(z.object({ file: z.string(), n: z.number() }))
        .parse(rows)
        .map(({ file, n }) => [file, n]),
    );
  } finally {
    db.close();
  }
};

const waitFor = async (what: string, done: () => boolean): Promise<void> =>
  vi.waitFor(
    () => {
      if (!done()) {
        throw new Error(`not reached in ${String(WAIT_MS)} ms: ${what}`);
      }
    },
    { timeout: WAIT_MS, interval: 5 },
  );

/** A few real macrotasks: long enough for the paced repair to have queued an op, had it started. */
const settleTurns = async (): Promise<void> => {
  for (let turn = 0; turn < 200; turn += 1) {
    await nextMacrotask();
  }
};

describe('store m2', { timeout: TEST_TIMEOUT_MS }, () => {
  const made: string[] = [];
  const opened: Store[] = [];

  afterEach(async () => {
    vi.restoreAllMocks();
    for (const store of opened.splice(0)) {
      await store.close();
    }
    for (const dir of made.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  const tempDir = (): string => {
    const dir = mkdtempSync(join(tmpdir(), 'ew-store-m2-'));
    made.push(dir);
    return dir;
  };

  const open = async (
    dataDir: string,
    extra: Partial<StoreOpenOptions> & {
      readonly clocks: TestClocks;
      readonly logger?: StoreLogger;
    },
  ): Promise<Store> => {
    const store = await openStore({
      dataDir,
      game: 'poe2',
      migrations: fullSchemaFolders(),
      logger: recorder().logger,
      settingsSchemas: {},
      ...extra,
    });
    if (!store.ok) {
      throw new Error(`open failed: ${store.error.code} ${store.error.detail}`);
    }
    opened.push(store.value);
    return store.value;
  };

  const closeLast = async (): Promise<void> => {
    await opened.pop()?.close();
  };

  /** Appends each line through the store and waits for its rows. */
  const appendAll = async (
    store: Store,
    dataDir: string,
    lines: readonly { readonly id: string; readonly rows: number; readonly ts: number }[],
  ): Promise<void> => {
    const before = Object.values(rowsByFile(dataDir)).reduce((sum, n) => sum + n, 0);
    for (const line of lines) {
      const appended = await store.archive.append(
        fetchRecord(line.id, line.rows, line.ts),
        new AbortController().signal,
      );
      expect(appended.ok).toBe(true);
    }
    const want = before + lines.reduce((sum, line) => sum + line.rows, 0);
    await waitFor(
      'the appended rows',
      () => Object.values(rowsByFile(dataDir)).reduce((sum, n) => sum + n, 0) === want,
    );
  };

  const markUnclean = (dataDir: string, sql: readonly string[]): void => {
    const db = new Database(stateFile(dataDir));
    try {
      for (const statement of sql) {
        db.prepare(statement).run();
      }
      db.prepare("update meta set value = '0' where key = 'store_clean_shutdown'").run();
    } finally {
      db.close();
    }
  };

  /**
   * A day-26 line (1 row), a day-27 line (2 rows) and 5 day-27 lines (1 row each), closed cleanly; then the 5 lines'
   * rows and the day-26 row removed and the flag set unclean: only a read of day 26 could bring its row back.
   */
  const tailFolder = async (): Promise<string> => {
    const dataDir = tempDir();
    const clocks = testClocks();
    const store = await open(dataDir, { clocks });
    await appendAll(store, dataDir, [{ id: 'd26', rows: 1, ts: NOON_26 }]);
    clocks.setWall(NOON_27);
    await appendAll(store, dataDir, [
      { id: 'kept', rows: 2, ts: NOON_27 },
      ...[1, 2, 3, 4, 5].map((n) => ({ id: `lost-${String(n)}`, rows: 1, ts: NOON_27 + n })),
    ]);
    await closeLast();
    expect(rowsByFile(dataDir)).toEqual({ [DAY_26]: 1, [DAY_27]: 7 });
    markUnclean(dataDir, [
      'delete from listing_snapshots where id in (select id from listing_snapshots order by id desc limit 5)',
      `delete from listing_snapshots where archive_file = '${DAY_26}'`,
    ]);
    expect(rowsByFile(dataDir)).toEqual({ [DAY_27]: 2 });
    return dataDir;
  };

  const passingCheck: QuickCheckRun = async () => Promise.resolve({ ok: true, value: true });
  const failingCheck: QuickCheckRun = async () =>
    Promise.resolve({ ok: false, error: '*** in database main ***' });

  it("an unclean open with quick_check passing and 5 rowless lines in the newest day file reports ready first and then inserts the 5 lines' rows with no earlier day file read, and a failing quick_check inserts none", async () => {
    const passing = await tailFolder();
    const log = recorder();
    const store = await open(passing, {
      clocks: testClocks(),
      logger: log.logger,
      quickCheck: passingCheck,
      // S9's listing deriver alone: the case counts listing_snapshots rows (S12a AC37 covers my_listing_asks).
      derivers: [listingSnapshotsDeriver],
    });
    // Ready: openStore answered before the repair inserted anything.
    expect(rowsByFile(passing)).toEqual({ [DAY_27]: 2 });
    await waitFor('the tail repair', () =>
      log.lines.some((line) => line.msg === 'rebuild.tail_repair_done'),
    );
    expect(rowsByFile(passing)).toEqual({ [DAY_27]: 7 });
    expect(log.lines.filter((line) => line.msg === 'rebuild.tail_repair_file')).toEqual([
      { obj: { file: DAY_27, inserted: 5 }, msg: 'rebuild.tail_repair_file' },
    ]);
    expect(store.health().quickCheck).toBe('ok');

    const failing = await tailFolder();
    const failedLog = recorder();
    const failed = await open(failing, {
      clocks: testClocks(),
      logger: failedLog.logger,
      quickCheck: failingCheck,
    });
    await waitFor('the failed check', () => failed.health().quickCheck === 'failed');
    await settleTurns();
    expect(rowsByFile(failing)).toEqual({ [DAY_27]: 2 });
    // The halted writer would refuse its ops anyway: the repair itself never started.
    expect(failedLog.lines.some((line) => line.msg.startsWith('rebuild.'))).toBe(false);
  });

  it('an unclean open with tailRepair false inserts no row after quick_check passes', async () => {
    const dataDir = await tailFolder();
    const log = recorder();
    const store = await open(dataDir, {
      clocks: testClocks(),
      logger: log.logger,
      quickCheck: passingCheck,
      tailRepair: false,
    });
    await waitFor('the passing check', () => store.health().quickCheck === 'ok');
    await settleTurns();
    expect(rowsByFile(dataDir)).toEqual({ [DAY_27]: 2 });
    expect(log.lines.some((line) => line.msg.startsWith('rebuild.'))).toBe(false);
  });

  it('a hard stop simulated by copying the state file without its WAL frames past the last checkpoint over an intact archive brings listing_snapshots back to its count before the stop', async () => {
    const live = tempDir();
    const clocks = testClocks();
    clocks.setWall(NOON_27);
    const first = await open(live, { clocks });
    await appendAll(
      first,
      live,
      [1, 2, 3].map((n) => ({ id: `a-${String(n)}`, rows: 2, ts: NOON_27 + n })),
    );
    await closeLast();
    // A clean reopen writes the unclean flag: one checkpoint folds it into the file, as a running daemon's would.
    const second = await open(live, { clocks });
    const checkpoint = new Database(stateFile(live));
    checkpoint.pragma('wal_checkpoint(PASSIVE)');
    checkpoint.close();
    await appendAll(
      second,
      live,
      [4, 5, 6].map((n) => ({ id: `b-${String(n)}`, rows: 2, ts: NOON_27 + n })),
    );
    const before = rowsByFile(live);
    expect(before).toEqual({ [DAY_27]: 12 });

    // The hard stop: the file as it stood at its last checkpoint, no WAL, the archive whole.
    const stopped = tempDir();
    copyFileSync(stateFile(live), stateFile(stopped));
    cpSync(join(live, 'archive'), join(stopped, 'archive'), { recursive: true });
    await closeLast();
    expect(rowsByFile(stopped)).toEqual({ [DAY_27]: 6 });

    const log = recorder();
    await open(stopped, { clocks: testClocks(), logger: log.logger });
    await waitFor('the tail repair', () =>
      log.lines.some((line) => line.msg === 'rebuild.tail_repair_done'),
    );
    expect(rowsByFile(stopped)).toEqual(before);
  });

  it('close with one read in flight answers new reads closed, ends the in-flight read within 2000 ms and leaves the WAL empty or absent', async () => {
    const dataDir = tempDir();
    const clocks = testClocks();
    const store = await open(dataDir, {
      clocks,
      // The source entry: Node strips its types in the worker thread too.
      readWorkerUrl: new URL('./read-worker/worker.ts', import.meta.url),
    });
    await appendAll(store, dataDir, [{ id: 'r-1', rows: 2, ts: NOON_26 }]);
    const params = { table: 'listing_snapshots' };
    // A first read starts the worker, so the next one is posted to it at once.
    expect(await store.reads.run('rebuild.countsByFile', params)).toEqual({
      ok: true,
      value: [{ file: DAY_26, rows: 2 }],
    });

    const pragma = vi.spyOn(Database.prototype, 'pragma');
    const order = { settledAt: -1 };
    const inFlight = store.reads.run('rebuild.countsByFile', params).then((answer) => {
      order.settledAt = pragma.mock.calls.length;
      return answer;
    });
    const closeAt = clocks.monoMs();
    opened.splice(0);
    const closing = store.close();
    const late = await store.reads.run('rebuild.countsByFile', params);
    // Close may run on meanwhile: R22 holds its checkpoint until the read ended.
    await settleTurns();
    // The drain's 2000 ms pass on the monotonic clock: the worker is terminated if it has not answered.
    clocks.advance(2000);
    const settled = await inFlight;
    await closing;

    expect(late).toMatchObject({ ok: false, error: { code: 'store.read' } });
    expect(settled.ok || settled.error.code === 'store.read').toBe(true);
    const checkpointAt = pragma.mock.calls.findIndex(
      ([source]) => source === 'wal_checkpoint(TRUNCATE)',
    );
    expect(order.settledAt).toBeGreaterThanOrEqual(0);
    expect(checkpointAt).toBeGreaterThanOrEqual(order.settledAt);
    expect(clocks.monoMs() - closeAt).toBeLessThanOrEqual(2000);
    const wal = `${stateFile(dataDir)}-wal`;
    expect(existsSync(wal) ? statSync(wal).size : 0).toBe(0);
  });

  it('an openStore whose settings store section says durableFull true runs putDurable under FULL, and one without it under NORMAL', async () => {
    const exec = vi.spyOn(Database.prototype, 'exec');
    const synchronousSets = (): unknown[] =>
      exec.mock.calls
        .map(([source]) => source)
        .filter((source) => source.startsWith('PRAGMA synchronous'));
    const on = tempDir();
    writeFileSync(join(on, 'settings.json'), '{"v":1,"store":{"durableFull":true}}');
    const durable = await open(on, { clocks: testClocks() });
    exec.mockClear();
    await durable.meta.putDurable('durable.on', '1');
    expect(synchronousSets()).toEqual(['PRAGMA synchronous = FULL', 'PRAGMA synchronous = NORMAL']);

    const plain = await open(tempDir(), { clocks: testClocks() });
    exec.mockClear();
    await plain.meta.putDurable('durable.off', '1');
    expect(synchronousSets()).toEqual([]);
  });
});
