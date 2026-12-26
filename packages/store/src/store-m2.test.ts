// @layer unit. S9 R2, R30: the assembled store writes through the statement guard, and createTestStore's durableFull runs putDurable under FULL.
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { LeagueIdSchema, parseJson, QueryIdSchema } from '@exile-workbench/contracts';
import { createTestStore } from '../testing/create-test-store.ts';
import { FakeMonoClock, FakeWallClock, fakeStoreClocks } from '../testing/fake-clocks.ts';
import { MemoryArchive } from '../testing/memory-archive.ts';
import { M1_FOLDERS, migratedMemoryDb } from '../testing/migrated-db.ts';
import type { TradeArchiveRecord } from './archive/types.ts';
import type { StoreLogger } from './deps.ts';
import { wrapReadConnection } from './read-conn.ts';
import { DERIVERS } from './rebuild/derivers.ts';
import type { Settings } from './settings/settings.ts';
import { createM2 } from './store-m2.ts';
import { assembleStore } from './store.ts';

const NOON_26 = Date.UTC(2026, 9, 26, 12, 0, 0);
const REJECTED_FILE = 'store-rejected/2026-10-26.jsonl';
const UPDATE_SQL = 'UPDATE "price_checks" SET "status" = ?';

const silent = {
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
} as const satisfies StoreLogger;

const noSettings = {
  read: () => ({ v: 1 }),
  update: async () =>
    Promise.resolve({ ok: false, error: { code: 'store.settings', detail: 'no schemas' } }),
} as const satisfies Settings;

const RejectedLineSchema = z.object({
  op: z.string(),
  error: z.object({ code: z.string(), message: z.string() }),
});

const record = {
  v: 1,
  id: 'line-1',
  ts: NOON_26,
  durationMs: 1,
  game: 'poe2',
  kind: 'fetch',
  identity: 'identity-1',
  priority: 'click',
  origin: 'test',
  league: LeagueIdSchema.parse('Standard'),
  queryId: QueryIdSchema.parse('q-guard'),
  parentId: null,
  chunk: null,
  method: 'GET',
  url: 'https://example.invalid/api/trade2/fetch/x',
  requestHeaders: { accept: 'application/json', 'user-agent': 'test' },
  requestBody: null,
  status: 200,
  responseHeaders: {},
  body: '{}',
  bodyBase64: null,
  bodyBytes: 2,
  outcome: 'ok',
} as const satisfies TradeArchiveRecord;

/** Every `PRAGMA synchronous` text any connection executed since `vi.spyOn`, in order. */
const synchronousSets = (spy: { readonly mock: { readonly calls: unknown[][] } }): unknown[] =>
  spy.mock.calls
    .map(([source]) => source)
    .filter((source) => typeof source === 'string' && source.startsWith('PRAGMA synchronous'));

describe('store m2', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('an op preparing an UPDATE of price_checks through the assembled store rejects with its store-rejected line', async () => {
    const mono = new FakeMonoClock();
    const clocks = fakeStoreClocks(new FakeWallClock(NOON_26), mono);
    const archive = new MemoryArchive(mono);
    const db = migratedMemoryDb(M1_FOLDERS);
    db.prepare(
      "INSERT INTO price_checks (ts, kind, origin, item_hash, item_text, searches, fetches) VALUES (?, 'run', 'test', 'h1', 'item', 0, 0)",
    ).run(NOON_26);
    const store = assembleStore({
      db,
      readDb: wrapReadConnection(db, clocks, silent),
      archiveFs: archive,
      settings: noSettings,
      clocks,
      logger: silent,
      path: ':memory:',
      quickCheck: null,
      durableFull: false,
      readWorker: null,
      tailRepair: false,
      derivers: DERIVERS,
      ingest: () => [
        {
          kind: 'update.price_checks',
          bytes: 100,
          row: { sql: UPDATE_SQL },
          run: (writerDb) => {
            writerDb.prepare(UPDATE_SQL).run('done');
          },
        },
      ],
    });

    expect((await store.archive.append(record, new AbortController().signal)).ok).toBe(true);
    await mono.advanceAsync(0);
    // The raw handle would have run it: the store's writer did not.
    expect(
      db.prepare("SELECT count(*) FROM price_checks WHERE status = 'done'").pluck().get(),
    ).toBe(0);
    // Close drains the writer: the rejected line is appended by then.
    await store.close();

    const lines = new TextDecoder()
      .decode(archive.bytesOf(REJECTED_FILE))
      .split('\n')
      .filter((line) => line !== '')
      .map((line) => parseJson(line, RejectedLineSchema, 'store-rejected line'));
    expect(lines.map((line) => (line.ok ? line.value.op : line.error))).toEqual([
      'update.price_checks',
    ]);
    expect(lines[0]?.ok === true ? lines[0].value.error.message : '').toMatch(
      /^statement refused: /u,
    );
  });

  it('createTestStore with durableFull true runs putDurable under FULL, and an openStore whose settings store section says durableFull true does the same', async () => {
    const exec = vi.spyOn(Database.prototype, 'exec');
    const on = createTestStore({ folders: M1_FOLDERS, durableFull: true });
    await on.store.meta.putDurable('durable.on', '1');
    expect(synchronousSets(exec)).toEqual([
      'PRAGMA synchronous = FULL',
      'PRAGMA synchronous = NORMAL',
    ]);
    await on.store.close();

    exec.mockClear();
    const off = createTestStore({ folders: M1_FOLDERS });
    await off.store.meta.putDurable('durable.off', '1');
    expect(synchronousSets(exec)).toEqual([]);
    await off.store.close();
    // The openStore half opens a temp data folder: store-m2.module.test.ts.
  });

  it('a repair waiting out a queue_full retry when close begins wakes at once, queues no further op and arms no timer', async () => {
    const mono = new FakeMonoClock();
    const clocks = fakeStoreClocks(new FakeWallClock(NOON_26), mono);
    const archive = new MemoryArchive(mono);
    await archive.append('s/2026-10-26.jsonl', new TextEncoder().encode('{"v":1}\n{"v":1}\n'));
    const db = migratedMemoryDb(M1_FOLDERS);
    const closing = { began: false };
    const submits: string[] = [];
    const m2 = createM2(
      {
        readDb: wrapReadConnection(db, clocks, silent),
        archiveFs: archive,
        clocks,
        logger: silent,
        path: ':memory:',
        readWorker: null,
        tailRepair: true,
        derivers: [
          {
            table: 't',
            streams: ['s'],
            lineIndexColumn: 'i',
            lookup: [],
            derive: (_record, ref) => [
              { archive_file: ref.file, archive_offset: ref.offset, i: 0 },
            ],
          },
        ],
      },
      {
        writer: {
          submit: async (op) => {
            submits.push(op.kind);
            return Promise.resolve({
              ok: false,
              error: { code: 'store.queue_full', detail: 'full' },
            });
          },
        },
        stopped: () => closing.began,
      },
    );

    const repair = m2.rebuild.repair(null);
    // The paced reader yields on a real macrotask: wait for its first op.
    // Fake time moves only until that op: its retry wait is never reached by the clock.
    await vi.waitFor(async () => {
      if (submits.length === 0) {
        await mono.advanceAsync(100);
      }
      expect(submits).toEqual(['t']);
    });
    const waitingAt = mono.monoMs();
    expect(mono.pending()).toBe(1);

    closing.began = true;
    m2.stopTail();
    const report = await repair;

    expect(report.incomplete).toMatchObject({ reason: 'stopped', file: 's/2026-10-26.jsonl' });
    expect(submits).toEqual(['t']);
    expect(mono.pending()).toBe(0);
    expect(mono.monoMs()).toBe(waitingAt);
    db.close();
  });
});
