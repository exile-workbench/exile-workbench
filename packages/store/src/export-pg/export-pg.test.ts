// @layer module. S11 R6, R17, AC7: store.exportPg appends a page's lines in order, its op goes through the armed writer, a refused op leaves the watermark, a disk-full batch answers retryable.
import { describe, expect, it } from 'vitest';
import { createTestStore, type TestStore } from '../../testing/create-test-store.ts';
import { FakeMonoClock, FakeWallClock, fakeStoreClocks } from '../../testing/fake-clocks.ts';
import { MemoryArchive } from '../../testing/memory-archive.ts';
import { exportPgDb, exportPgFolders } from '../../testing/export-pg-schema.ts';
import { createExportPgStore } from './export-pg.ts';
import type { ImportPage } from './import-op.ts';
import type { OldRow } from './types.ts';

const NOON = Date.UTC(2026, 10, 1, 12, 0, 0);
const TABLE = 'my_listings';
const STREAM_FILE = `export-pg/${TABLE}/2026-11-01.jsonl`;

const listing = (id: string, firstSeen: number): OldRow => ({
  league: 'Standard',
  listing_id: id,
  account: 'Me#0001',
  first_seen: firstSeen,
  last_seen: 2,
});

const envelope = (row: OldRow): string =>
  JSON.stringify({ v: 1, table: TABLE, exportedAt: NOON, row });

/** Lets the writer run: its 0 ms batch start on the fake clock and its real macrotask hop after a durable op. */
const settle = async <T>(h: TestStore, pending: Promise<T>): Promise<T> => {
  const state = { done: false };
  const finish = (): void => {
    state.done = true;
  };
  pending.then(finish, finish);
  for (let i = 0; i < 50 && !state.done; i += 1) {
    await h.mono.advanceAsync(0);
    await new Promise<void>((resolve) => {
      // lift-verified 2026-11-01 no-restricted-globals fires on setImmediate without it
      // eslint-disable-next-line no-restricted-globals -- the writer's one real macrotask hop after a durable op (S5 AC54)
      setImmediate(resolve);
    });
  }
  return pending;
};

const pageOf = (
  rows: readonly OldRow[],
  refs: readonly { file: string; offset: number; length: number }[],
  watermarkId: number,
): Omit<ImportPage, 'nowMs'> => ({
  table: TABLE,
  target: 'my_listings',
  game: 'poe2',
  lines: rows.map((row, i) => {
    const ref = refs[i];
    if (ref === undefined) {
      throw new Error('a row has no ref');
    }
    return { row, ref };
  }),
  ownKeys: new Set(),
  watermark: { id: watermarkId, ts: null },
  exportedAt: NOON,
});

describe('exportPg', () => {
  it('a page of 3 rows appends 3 envelope lines to export-pg/<table> in order and the op is queued only after the 3 refs resolved', async () => {
    const h = createTestStore({ folders: exportPgFolders(), now: NOON });
    const rows = [listing('L1', 1), listing('L2', 1), listing('L3', 1)];
    const texts = rows.map((row) => envelope(row));
    const appended = await settle(
      h,
      h.store.exportPg.appendLines(TABLE, texts, new AbortController().signal),
    );
    if (!appended.ok) {
      throw new Error(appended.error.detail);
    }
    expect(appended.value.map((ref) => ref.file)).toStrictEqual([
      STREAM_FILE,
      STREAM_FILE,
      STREAM_FILE,
    ]);
    const bytes = await h.archive.readRange(STREAM_FILE, 0, 1_000_000);
    expect(new TextDecoder().decode(bytes)).toBe(texts.map((text) => `${text}\n`).join(''));
    let offset = 0;
    for (const [i, ref] of appended.value.entries()) {
      expect(ref).toStrictEqual({ file: STREAM_FILE, offset, length: texts[i]?.length });
      offset += (texts[i]?.length ?? 0) + 1;
    }
    expect(h.store.exportPg.watermark(TABLE)).toStrictEqual({ ok: true, value: null });

    const answer = await settle(h, h.store.exportPg.importPage(pageOf(rows, appended.value, 3)));
    expect(answer).toStrictEqual({
      kind: 'ok',
      report: {
        table: TABLE,
        inserted: { my_listings: 3 },
        kept: {},
        skipped: {},
        rungsStripped: 0,
        stamps: [],
      },
    });
    expect(h.store.exportPg.watermark(TABLE)).toStrictEqual({
      ok: true,
      value: { id: 3, ts: null },
    });
    await h.store.close();
  });

  it('an op refused by a STRICT mismatch answers refused with its table and first key and leaves the watermark, and a disk-full batch answers retryable', async () => {
    const h = createTestStore({ folders: exportPgFolders(), now: NOON });
    const ref = { file: STREAM_FILE, offset: 0, length: 10 };
    const good = await settle(h, h.store.exportPg.importPage(pageOf([listing('L1', 1)], [ref], 1)));
    expect(good.kind).toBe('ok');
    // first_seen_ms is INTEGER in a STRICT table: 1.5 is SQLITE_CONSTRAINT_DATATYPE.
    const refused = await settle(
      h,
      h.store.exportPg.importPage(pageOf([listing('L7', 1.5)], [ref], 2)),
    );
    expect(refused).toMatchObject({ kind: 'refused', table: TABLE, firstKey: '["Standard","L7"]' });
    expect(refused.kind === 'refused' ? refused.error : '').toMatch(
      /^SQLITE_CONSTRAINT_DATATYPE: /u,
    );
    expect(h.store.exportPg.watermark(TABLE)).toStrictEqual({
      ok: true,
      value: { id: 1, ts: null },
    });
    await h.store.close();

    const mono = new FakeMonoClock();
    const full = createExportPgStore({
      append: async () =>
        Promise.resolve({
          ok: false,
          error: { kind: 'archive', cause: 'closed', detail: 'unused' },
        }),
      submitDurable: async () =>
        Promise.resolve({
          ok: false,
          error: { code: 'store.write', detail: 'SQLITE_FULL: database or disk is full' },
        }),
      read: async () =>
        Promise.resolve({ ok: false, error: { code: 'archive.missing', detail: 'unused' } }),
      readDb: exportPgDb(),
      fs: new MemoryArchive(mono),
      clocks: fakeStoreClocks(new FakeWallClock(NOON), mono),
      yieldMacrotask: async () => Promise.resolve(),
    });
    expect(await full.importPage(pageOf([listing('L1', 1)], [ref], 1))).toStrictEqual({
      kind: 'retryable',
      error: { code: 'store.write', detail: 'SQLITE_FULL: database or disk is full' },
    });
  });
});
