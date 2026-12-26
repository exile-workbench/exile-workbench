// @layer module. S9 R27, R28, AC36: repair over a temp data folder written by openStore, through the store's writer on the state file.
// eslint-disable-next-line no-restricted-imports -- AC36 builds a temp data dir and removes it (S9 constraints)
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
// eslint-disable-next-line no-restricted-imports -- repair's yieldMacrotask is a real macrotask here, as the daemon's (S9 R29)
import { setImmediate as nextMacrotask } from 'node:timers/promises';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import { fetchRecord, shortTimerClocks } from '../../testing/fetch-lines.ts';
import { fullSchemaFolders } from '../../testing/full-schema.ts';
import { createAppender } from '../archive/appender.ts';
import { createNodeArchiveFs } from '../archive/node-fs.ts';
import type { StoreClocks, StoreLogger } from '../deps.ts';
import { openStore, type Store } from '../open.ts';
// S9's listing deriver alone: these cases count listing_snapshots rows, my_listing_asks has its own (S12a AC37).
import { listingSnapshotsDeriver } from '../trade/deriver.ts';
import { createWriter, type Writer } from '../writer/writer.ts';
import { repairFromArchive, type RepairReport } from './repair.ts';

const NOON_27 = Date.UTC(2026, 9, 27, 12, 0, 0);
const DAY_27 = 'trade2-fetch/2026-10-27.jsonl';

const silent = {
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
} as const satisfies StoreLogger;

type Opened = {
  readonly db: Database.Database;
  readonly writer: Writer;
  readonly close: () => Promise<void>;
};

/** The state file under the store's writer and appender, as `store.ts`'s createCore wires them. */
const openWriter = (dataDir: string, clocks: StoreClocks): Opened & { readonly root: string } => {
  const db = new Database(join(dataDir, 'state-poe2.db'));
  const root = join(dataDir, 'archive', 'poe2');
  const late: { writer: Writer | null } = { writer: null };
  const appender = createAppender({
    fs: createNodeArchiveFs(root),
    clocks,
    logger: silent,
    onResult: (succeeded, detail) => {
      late.writer?.noteAppend(succeeded, detail);
    },
  });
  const writer = createWriter({ db, appender, clocks, logger: silent });
  late.writer = writer;
  return {
    db,
    writer,
    root,
    close: async () => {
      await writer.drain();
      await appender.close();
      db.close();
    },
  };
};

const repair = async (dataDir: string): Promise<RepairReport> => {
  const clocks = shortTimerClocks(NOON_27);
  const opened = openWriter(dataDir, clocks);
  try {
    return await repairFromArchive(
      {
        writer: opened.writer,
        archiveFs: createNodeArchiveFs(opened.root),
        readDb: opened.db,
        clocks,
        logger: silent,
        yieldMacrotask: async () => nextMacrotask(),
        stopped: () => false,
        derivers: [listingSnapshotsDeriver],
      },
      null,
    );
  } finally {
    await opened.close();
  }
};

const snapshotIds = (dataDir: string): unknown[] => {
  const db = new Database(join(dataDir, 'state-poe2.db'), { readonly: true });
  try {
    return db
      .prepare(
        'SELECT archive_offset, result_index, listing_id FROM listing_snapshots ORDER BY archive_offset, result_index',
      )
      .all();
  } finally {
    db.close();
  }
};

describe('repair', () => {
  const made: string[] = [];
  const opened: Store[] = [];

  afterEach(async () => {
    for (const store of opened.splice(0)) {
      await store.close();
    }
    for (const dir of made.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('over a table that lost 3 rows it inserts those 3 and no other, and a second repair inserts 0', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'ew-store-repair-'));
    made.push(dataDir);
    const store = await openStore({
      dataDir,
      game: 'poe2',
      migrations: fullSchemaFolders(),
      clocks: shortTimerClocks(NOON_27),
      logger: silent,
      settingsSchemas: {},
    });
    if (!store.ok) {
      throw new Error(`open failed: ${store.error.code} ${store.error.detail}`);
    }
    opened.push(store.value);
    for (const [i, rows] of [10, 0, 4].entries()) {
      const appended = await store.value.archive.append(
        fetchRecord({ id: `line-${String(i)}`, game: 'poe2', rows, ts: NOON_27 + i }),
        new AbortController().signal,
      );
      expect(appended.ok).toBe(true);
    }
    await store.value.meta.putDurable('repair.committed', 'yes');
    await opened.splice(0)[0]?.close();
    const before = snapshotIds(dataDir);
    expect(before).toHaveLength(14);

    const lose = new Database(join(dataDir, 'state-poe2.db'));
    const removed = lose
      .prepare(
        'delete from listing_snapshots where id in (select id from listing_snapshots order by id desc limit 3)',
      )
      .run().changes;
    lose.close();
    expect(removed).toBe(3);

    expect(await repair(dataDir)).toEqual({
      files: [{ file: DAY_27, inserted: 3 }],
      refused: [],
      incomplete: null,
    });
    expect(snapshotIds(dataDir)).toEqual(before);

    expect(await repair(dataDir)).toEqual({
      files: [{ file: DAY_27, inserted: 0 }],
      refused: [],
      incomplete: null,
    });
    expect(snapshotIds(dataDir)).toEqual(before);
  });
});
