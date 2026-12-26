// @layer unit. S9 R25, R27, AC33, AC37: the live ingest and the deriver give equal rows, and a live op and a repair op for one line leave its rows once.
import type Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { readFixture } from '@exile-workbench/config/testing';
import { LeagueIdSchema, parseJson, QueryIdSchema } from '@exile-workbench/contracts';
import { FakeMonoClock, FakeWallClock, fakeStoreClocks } from '../../testing/fake-clocks.ts';
import { MemoryArchive } from '../../testing/memory-archive.ts';
import { M1_FOLDERS, migratedMemoryDb } from '../../testing/migrated-db.ts';
import { createAppender } from '../archive/appender.ts';
import { createArchive, type Archive } from '../archive/facade.ts';
import { createReader } from '../archive/reader.ts';
import type { ArchiveRef, TradeArchiveRecord } from '../archive/types.ts';
import type { StoreLogger } from '../deps.ts';
import type { Reads } from '../read-worker/types.ts';
import { countsByFile } from '../rebuild/counts.ts';
import { deriveOp } from '../rebuild/deriver.ts';
import { repairFromArchive, type RepairReport } from '../rebuild/repair.ts';
import { verifyReads, type VerifyReport } from '../rebuild/verify.ts';
import { createWriter, type Writer } from '../writer/writer.ts';
import { listingSnapshotsDeriver } from './deriver.ts';
import { ingestOp } from './ingest.ts';

const FIXTURE = 'packages/contracts/fixtures/trade2/f/fetch-securable.json';
const NOON_26 = Date.UTC(2026, 9, 26, 12, 0, 0);
const REF = {
  file: 'trade2-fetch/2026-10-26.jsonl',
  offset: 0,
  length: 10,
} as const satisfies ArchiveRef;
const silent = {
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
} as const satisfies StoreLogger;

const WrapperSchema = z.looseObject({ body: z.string() });

const recordedBody = (): string => {
  const wrapper = parseJson(readFixture(FIXTURE), WrapperSchema, 'fetch-securable wrapper');
  if (!wrapper.ok) {
    throw new Error('the fixture wrapper does not parse');
  }
  return wrapper.value.body;
};

const fetchRecord = (body: string): TradeArchiveRecord => ({
  v: 1,
  id: 'rec-1',
  ts: NOON_26,
  durationMs: 120,
  game: 'poe2',
  kind: 'fetch',
  identity: 'identity-1',
  priority: 'click',
  origin: 'test',
  league: LeagueIdSchema.parse('Rise of the Abyssal'),
  queryId: QueryIdSchema.parse('q-securable'),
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

type Harness = {
  readonly db: Database.Database;
  readonly mono: FakeMonoClock;
  readonly fs: MemoryArchive;
  readonly writer: Writer;
  readonly archive: Archive;
};

const harness = (): Harness => {
  const wall = new FakeWallClock(NOON_26);
  const mono = new FakeMonoClock();
  const clocks = fakeStoreClocks(wall, mono);
  const fs = new MemoryArchive(mono);
  const db = migratedMemoryDb(M1_FOLDERS);
  const late: { writer: Writer | null } = { writer: null };
  const appender = createAppender({
    fs,
    clocks,
    logger: silent,
    onResult: (ok, detail) => late.writer?.noteAppend(ok, detail),
  });
  const writer = createWriter({ db, appender, clocks, logger: silent });
  late.writer = writer;
  const reader = createReader({ fs, logger: silent });
  const archive = createArchive({ appender, reader, writer, ingest: ingestOp, clocks });
  return { db, mono, fs, writer, archive };
};

const storedRows = (db: Database.Database): readonly Readonly<Record<string, unknown>>[] =>
  z
    .array(z.record(z.string(), z.unknown()))
    .parse(db.prepare('SELECT * FROM listing_snapshots ORDER BY result_index, id').all())
    .map((row) => Object.fromEntries(Object.entries(row).filter(([column]) => column !== 'id')));

describe('listing deriver', () => {
  it('the recorded fetch-securable.json answer appended live and its line derived again give 10 rows equal in every column but id', async () => {
    const h = harness();
    const appended = await h.archive.append(
      fetchRecord(recordedBody()),
      new AbortController().signal,
    );
    if (!appended.ok) {
      throw new Error(appended.error.detail);
    }
    await h.mono.advanceAsync(0);
    await h.writer.drain();
    const line = await h.archive.read(appended.value);
    if (!line.ok) {
      throw new Error(line.error.detail);
    }
    const record = parseJson(line.value, z.unknown(), 'archive line');
    if (!record.ok) {
      throw new Error('the archived line does not parse');
    }

    const derived = listingSnapshotsDeriver.derive(record.value, appended.value);
    const live = storedRows(h.db);
    expect(live).toHaveLength(10);
    expect(live).toStrictEqual(derived);
  });

  it("a live op and a repair op for the same line queued together leave the line's rows once", async () => {
    const h = harness();
    const record = fetchRecord(recordedBody());
    const [live] = ingestOp(record, REF);
    const repair = deriveOp(
      listingSnapshotsDeriver,
      listingSnapshotsDeriver.derive(record, REF),
      REF,
    );
    if (live === undefined || repair === null) {
      throw new Error('the recorded answer gives no op');
    }
    const results = Promise.all([h.writer.submit(live), h.writer.submit(repair)]);
    await h.mono.advanceAsync(0);
    await h.writer.drain();

    expect((await results).every((result) => result.ok)).toBe(true);
    expect(repair.inserted()).toBe(0);
    const rows = storedRows(h.db);
    expect(rows).toHaveLength(10);
    expect(rows.map((row) => row['result_index'])).toStrictEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  });

  it('a line the record schema refuses, or a fetch the rules turn down, derives no row', () => {
    const body = recordedBody();
    expect(listingSnapshotsDeriver.derive(null, REF)).toStrictEqual([]);
    expect(listingSnapshotsDeriver.derive({ kind: 'fetch' }, REF)).toStrictEqual([]);
    expect(
      listingSnapshotsDeriver.derive({ ...fetchRecord(body), status: 404 }, REF),
    ).toStrictEqual([]);
    expect(listingSnapshotsDeriver.derive(fetchRecord(body), REF)).toHaveLength(10);
  });
});

const EXPORT_FILE = 'export-pg/listing_snapshots/2026-10-26.jsonl';
const DAY_MS = 86_400_000;
const EntriesSchema = z.looseObject({ result: z.array(z.unknown()) });

/** The fetch-securable entries, as the old `listing_snapshots.raw` held one. */
const securableEntries = (): readonly unknown[] => {
  const parsed = parseJson(recordedBody(), EntriesSchema, 'fetch-securable body');
  if (!parsed.ok) {
    throw new Error('the recorded body does not parse');
  }
  return parsed.value.result;
};

const exportLine = (id: number, raw: string | null): string =>
  JSON.stringify({
    v: 1,
    table: 'listing_snapshots',
    exportedAt: NOON_26,
    row: { id, ts: NOON_26 - id, league: 'Rise of the Abyssal', listing_id: `L${String(id)}`, raw },
  });

const lineValue = (text: string): unknown => {
  const parsed = parseJson(text, z.unknown(), 'export line');
  if (!parsed.ok) {
    throw new Error('the export line does not parse');
  }
  return parsed.value;
};

/** Reads on the harness database in this thread, as the daemon's heavy read answers them. */
const dbReads = (db: Database.Database): Reads => ({
  run: async (_name, params) =>
    Promise.resolve({
      ok: true,
      value: countsByFile.run(db, z.object({ table: z.string() }).parse(params)),
    }),
});

/** Drives an async rebuild step to its end, firing its paced pauses on the fake clock. */
const driven = async <T>(mono: FakeMonoClock, step: () => Promise<T>): Promise<T> => {
  const box: { value: T | null } = { value: null };
  const run = step().then((value) => {
    box.value = value;
  });
  for (let i = 0; i < 1000 && box.value === null; i += 1) {
    await mono.advanceAsync(100);
  }
  await run;
  if (box.value === null) {
    throw new Error('the step did not finish');
  }
  return box.value;
};

describe('listing snapshots deriver', () => {
  it('two export-pg/listing_snapshots lines holding the fetch-securable entry and one with raw null derive 2 rows with origin export-pg, result_index 0 and their pointers, verifyReads on a fake wall clock one day later reports the file ok, a second repair inserts 0 rows, and the fetch-securable trade2-fetch line derives the same 10 rows as before', async () => {
    const h = harness();
    const [first, second] = securableEntries();
    const texts = [
      exportLine(1, JSON.stringify(first)),
      exportLine(2, JSON.stringify(second)),
      exportLine(3, null),
    ];
    const refs: ArchiveRef[] = [];
    let offset = 0;
    for (const text of texts) {
      const bytes = new TextEncoder().encode(`${text}\n`);
      await h.fs.append(EXPORT_FILE, bytes);
      refs.push({ file: EXPORT_FILE, offset, length: bytes.length });
      offset += bytes.length;
    }
    const derived = texts.map((text, i) => {
      const ref = refs[i];
      if (ref === undefined) {
        throw new Error('no ref');
      }
      return { rows: listingSnapshotsDeriver.derive(lineValue(text), ref), ref };
    });
    expect(derived.map((d) => d.rows.length)).toStrictEqual([1, 1, 0]);
    for (const { rows, ref } of derived) {
      const op = deriveOp(listingSnapshotsDeriver, rows, ref);
      if (op !== null) {
        const submitted = h.writer.submit(op);
        await h.mono.advanceAsync(0);
        await h.writer.drain();
        expect((await submitted).ok).toBe(true);
      }
    }
    const rows = storedRows(h.db);
    expect(rows).toHaveLength(2);
    expect(
      rows.map((row) => [
        row['origin'],
        row['result_index'],
        row['query_id'],
        row['ts'],
        row['league'],
        row['archive_file'],
        row['archive_offset'],
        row['archive_length'],
      ]),
    ).toStrictEqual(
      [0, 1].map((i) => [
        'export-pg',
        0,
        null,
        NOON_26 - (i + 1),
        'Rise of the Abyssal',
        EXPORT_FILE,
        refs[i]?.offset,
        refs[i]?.length,
      ]),
    );

    const clocks = fakeStoreClocks(new FakeWallClock(NOON_26 + DAY_MS), h.mono);
    const report: VerifyReport = await driven(h.mono, async () =>
      verifyReads({
        reads: dbReads(h.db),
        fs: h.fs,
        from: null,
        clocks,
        yieldMacrotask: async () => Promise.resolve(),
        derivers: [listingSnapshotsDeriver],
      }),
    );
    expect(report.exit).toBe(0);
    expect(report.files).toStrictEqual([{ file: EXPORT_FILE, expected: 2, found: 2, state: 'ok' }]);

    const repaired: RepairReport = await driven(h.mono, async () =>
      repairFromArchive(
        {
          writer: h.writer,
          archiveFs: h.fs,
          readDb: h.db,
          clocks,
          logger: silent,
          yieldMacrotask: async () => Promise.resolve(),
          stopped: () => false,
          derivers: [listingSnapshotsDeriver],
        },
        null,
      ),
    );
    expect(repaired.incomplete).toBeNull();
    expect(repaired.files.reduce((sum, file) => sum + file.inserted, 0)).toBe(0);
    expect(storedRows(h.db)).toHaveLength(2);

    const live = listingSnapshotsDeriver.derive(fetchRecord(recordedBody()), REF);
    expect(live).toHaveLength(10);
    expect(live.map((row) => [row.origin, row.archive_file, row.result_index])).toStrictEqual(
      Array.from({ length: 10 }, (_, i) => ['test', REF.file, i]),
    );
  });
});
