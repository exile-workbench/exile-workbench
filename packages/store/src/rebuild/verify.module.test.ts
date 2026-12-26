// @layer module. S9 R26, AC34, AC50: verify over a temp data folder written by openStore, beside a live store that holds daemon.lock.
// eslint-disable-next-line no-restricted-imports -- AC34, AC50 build temp data dirs, copy one and read the lock file (S9 constraints)
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
// eslint-disable-next-line no-restricted-imports -- the test clock fires its timers and the paced reader yields on a real macrotask
import { setImmediate as onMacrotask } from 'node:timers';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { readFixture } from '@exile-workbench/config/testing';
import { LeagueIdSchema, parseJson, QueryIdSchema } from '@exile-workbench/contracts';
import { fullSchemaFolders } from '../../testing/full-schema.ts';
import { realMacrotask } from '../../testing/real-macrotask.ts';
import type { TradeArchiveRecord } from '../archive/types.ts';
import type { StoreClocks, StoreLogger } from '../deps.ts';
import { openStore, type Store } from '../open.ts';
import { verifyFromArchive, type VerifyReport } from './verify.ts';

const FIXTURE = 'packages/contracts/fixtures/trade2/f/fetch-securable.json';
const NOON_27 = Date.UTC(2026, 9, 27, 12, 0, 0);
const NOON_28 = Date.UTC(2026, 9, 28, 12, 0, 0);
const DAY_27 = 'trade2-fetch/2026-10-27.jsonl';
const DAY_28 = 'trade2-fetch/2026-10-28.jsonl';
const LEAGUE = LeagueIdSchema.parse('Rise of the Abyssal');
const QUERY = QueryIdSchema.parse('q-verify');
// Timers this long (the 30000 ms size refresh) never fire here: the tests end long before.
const HELD_TIMER_MS = 1000;

const silent = {
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
} as const satisfies StoreLogger;

type Wall = { ms: number };

// Wall time is the test's, monotonic time moves only when a timer is set, short timers fire on the next macrotask.
const fakeClocks = (wall: Wall): StoreClocks => {
  const state = { now: 0 };
  return {
    nowMs: () => wall.ms,
    monoMs: () => state.now,
    yieldMacrotask: realMacrotask,
    setTimeout: (fn, ms) => {
      if (ms >= HELD_TIMER_MS) {
        return () => undefined;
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
  };
};

const WrapperSchema = z.looseObject({ body: z.string() });
const BodySchema = z.looseObject({ result: z.array(z.unknown()) });

/** The recorded fetch answer (10 entries) cut to its first `n` entries. */
const bodyOf = (n: number): string => {
  const wrapper = parseJson(readFixture(FIXTURE), WrapperSchema, 'fetch-securable wrapper');
  const body = wrapper.ok ? parseJson(wrapper.value.body, BodySchema, 'Trade2FetchAnswer') : null;
  if (body?.ok !== true) {
    throw new Error('the fixture answer does not parse');
  }
  return JSON.stringify({ ...body.value, result: body.value.result.slice(0, n) });
};

const fetchRecord = (id: string, body: string, ts: number): TradeArchiveRecord => ({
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
});

type FetchLine = { readonly id: string; readonly rows: number; readonly ts: number };

const verify = async (dataDir: string, wall: Wall): Promise<VerifyReport> =>
  verifyFromArchive({
    dataDir,
    from: null,
    clocks: fakeClocks(wall),
    logger: silent,
    yieldMacrotask: realMacrotask,
  });

describe('verify', () => {
  const made: string[] = [];
  const opened: Store[] = [];

  const tempDataDir = (): string => {
    const dir = mkdtempSync(join(tmpdir(), 'ew-store-verify-'));
    made.push(dir);
    return dir;
  };

  const openFull = async (dataDir: string, wall: Wall): Promise<Store> => {
    const store = await openStore({
      dataDir,
      game: 'poe2',
      // Every module's tables, as the daemon opens them: verify reads each DERIVERS table (S12a R35).
      migrations: fullSchemaFolders(),
      clocks: fakeClocks(wall),
      logger: silent,
      settingsSchemas: {},
    });
    if (!store.ok) {
      throw new Error(`open failed: ${store.error.code} ${store.error.detail}`);
    }
    opened.push(store.value);
    return store.value;
  };

  /** Appends one fetch line, then a durable meta write: the writer's FIFO commits the line's rows first. */
  const appendFetch = async (store: Store, line: FetchLine): Promise<void> => {
    const { id, rows, ts } = line;
    const appended = await store.archive.append(
      fetchRecord(id, bodyOf(rows), ts),
      new AbortController().signal,
    );
    if (!appended.ok) {
      throw new Error(`append failed: ${appended.error.detail}`);
    }
    await store.meta.putDurable(`verify.${id}`, 'committed');
  };

  afterEach(async () => {
    for (const store of opened.splice(0)) {
      await store.close();
    }
    for (const dir of made.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('three fetch lines yielding 10, 0 and 4 rows with 3 of 14 rows removed from a test copy report the one file with expected 14 and found 11 and exit 1, and the intact copy exits 0', async () => {
    const dataDir = tempDataDir();
    const wall = { ms: NOON_27 };
    const store = await openFull(dataDir, wall);
    await appendFetch(store, { id: 'ten', rows: 10, ts: NOON_27 });
    await appendFetch(store, { id: 'none', rows: 0, ts: NOON_27 + 1 });
    await appendFetch(store, { id: 'four', rows: 4, ts: NOON_27 + 2 });
    await store.close();
    opened.splice(opened.indexOf(store), 1);
    wall.ms = NOON_28;

    expect(await verify(dataDir, wall)).toEqual({
      exit: 0,
      files: [
        { file: DAY_27, expected: 14, found: 14, state: 'ok' },
        // my_listing_asks (S12a R35): these lines are of origin test, so its file derives and holds no row.
        { file: DAY_27, expected: 0, found: 0, state: 'ok' },
      ],
      reason: null,
    });

    const copy = tempDataDir();
    cpSync(dataDir, copy, { recursive: true });
    const db = new Database(join(copy, 'state-poe2.db'));
    const removed = db
      .prepare(
        'DELETE FROM listing_snapshots WHERE id IN (SELECT id FROM listing_snapshots ORDER BY id LIMIT 3)',
      )
      .run().changes;
    db.close();
    expect(removed).toBe(3);

    expect(await verify(copy, wall)).toEqual({
      exit: 1,
      files: [
        { file: DAY_27, expected: 14, found: 11, state: 'differs' },
        // my_listing_asks (S12a R35): these lines are of origin test, so its file derives and holds no row.
        { file: DAY_27, expected: 0, found: 0, state: 'ok' },
      ],
      reason: null,
    });
  });

  it("beside an openStore store holding daemon.lock and appending to the open day it exits 0 on an intact copy, reports the open day file open, takes no lock and the store's next commit succeeds", async () => {
    const dataDir = tempDataDir();
    const wall = { ms: NOON_27 };
    const store = await openFull(dataDir, wall);
    await appendFetch(store, { id: 'closed', rows: 10, ts: NOON_27 });
    wall.ms = NOON_28;
    await appendFetch(store, { id: 'open-1', rows: 4, ts: NOON_28 });
    const lock = join(dataDir, 'daemon.lock');
    const lockBefore = readFileSync(lock);
    const namesBefore = new Set(readdirSync(dataDir));

    const [report] = await Promise.all([
      verify(dataDir, wall),
      appendFetch(store, { id: 'open-2', rows: 4, ts: NOON_28 + 1 }),
    ]);

    expect(report.exit).toBe(0);
    expect(report.reason).toBeNull();
    expect(report.files[0]).toEqual({ file: DAY_27, expected: 10, found: 10, state: 'ok' });
    // Then my_listing_asks' files (S12a R35): nothing derives from lines of origin test.
    expect(report.files.slice(1).map((f) => [f.file, f.state])).toEqual([
      [DAY_28, 'open'],
      [DAY_27, 'ok'],
      [DAY_28, 'open'],
    ]);
    expect(new Set(readdirSync(dataDir))).toEqual(namesBefore);
    expect(readFileSync(lock)).toEqual(lockBefore);
    await store.meta.putDurable('verify.after', 'yes');
    expect(store.meta.get('verify.after')).toEqual({ ok: true, value: 'yes' });
  });
});
