// @layer module. S26 R8, AC7: verify over PoE1's own state file and archive folder of a temp data folder, written by the real store pair, read-only, and the tail repair after its unclean start (D-S26P-6).
import { createHash } from 'node:crypto';
// eslint-disable-next-line no-restricted-imports -- AC7 builds temp data dirs, hashes the state files and plants a foreign stamp (S26 AC7)
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
// eslint-disable-next-line no-restricted-imports -- verify's yieldMacrotask is a real macrotask here, as the daemon's (S9 R29)
import { setImmediate as nextMacrotask } from 'node:timers/promises';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import type { Game } from '@exile-workbench/contracts';
import { openTestStorePair } from '../../testing/create-test-store.ts';
import { fetchRecord, shortTimerClocks } from '../../testing/fetch-lines.ts';
import { fullSchemaFolders } from '../../testing/full-schema.ts';
import type { StoreLogger } from '../deps.ts';
import { openStore, type Store } from '../open.ts';
import { verifyFromArchive, type VerifyReport } from './verify.ts';

// The store pair's wall clock stands at 26.10.2026, verify runs a day later, so that day file is closed.
const DAY_AFTER = Date.UTC(2026, 9, 27, 12, 0, 0);
const POE1_DAY = 'trade-fetch/2026-10-26.jsonl';
// my_listing_asks (S28 R3): these lines are of origin test, so its file derives and holds no row.
const NO_ASKS = { file: POE1_DAY, expected: 0, found: 0, state: 'ok' } as const;

const silent = {
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
} as const satisfies StoreLogger;

/** Appends one fetch line, then a durable meta write, which starts the writer on fake clocks: the rows are committed once the store closed. */
const appendFetch = async (store: Store, game: Game): Promise<void> => {
  const appended = await store.archive.append(
    fetchRecord({ id: `fetch-${game}`, game, rows: 10, ts: DAY_AFTER }),
    new AbortController().signal,
  );
  if (!appended.ok) {
    throw new Error(`append failed: ${appended.error.detail}`);
  }
  await store.meta.putDurable(`verify.${game}`, 'committed');
};

const verifyPoe1 = async (dataDir: string): Promise<VerifyReport> =>
  verifyFromArchive({
    dataDir,
    game: 'poe1',
    from: null,
    clocks: shortTimerClocks(DAY_AFTER),
    logger: silent,
    yieldMacrotask: async () => nextMacrotask(),
  });

const sha256 = (path: string): string =>
  createHash('sha256').update(readFileSync(path)).digest('hex');

describe('verifyFromArchive poe1', () => {
  const made: string[] = [];
  const closers: (() => Promise<void>)[] = [];

  afterEach(async () => {
    for (const close of closers.splice(0)) {
      await close();
    }
    for (const dir of made.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('game poe1 opens state-poe1.db read-only and reads archive poe1, and a poe2 stamp under that name answers did not run store.wrong_game', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'ew-store-verify-poe1-'));
    made.push(dataDir);
    const pair = await openTestStorePair(dataDir, { folders: fullSchemaFolders() });
    closers.push(pair.close);
    await appendFetch(pair.poe1, 'poe1');
    await appendFetch(pair.poe2, 'poe2');
    // The close commits every queued row and leaves both files whole, their WALs truncated.
    await pair.close();
    const files = ['state-poe1.db', 'state-poe2.db'];
    const before = files.map((name) => sha256(join(dataDir, name)));

    const report = await verifyPoe1(dataDir);

    // PoE1's own stream, none of PoE2's trade2-fetch lines or rows.
    expect(report).toEqual({
      exit: 0,
      files: [{ file: POE1_DAY, expected: 10, found: 10, state: 'ok' }, NO_ASKS],
      reason: null,
    });
    expect(files.map((name) => sha256(join(dataDir, name)))).toEqual(before);

    const planted = join(dataDir, 'planted');
    mkdirSync(planted);
    copyFileSync(join(dataDir, 'state-poe2.db'), join(planted, 'state-poe1.db'));
    const refused = await verifyPoe1(planted);
    expect(refused).toMatchObject({ exit: 2, files: [] });
    expect(refused.reason).toMatch(/^store\.wrong_game /u);
  });

  it('a fetch record of game poe1 appended through the archive facade verifies ok in trade-fetch with no no-source row, a lost row of it reads as a mismatch, and repair inserts it again', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'ew-store-verify-poe1-'));
    made.push(dataDir);
    const pair = await openTestStorePair(dataDir, { folders: fullSchemaFolders() });
    closers.push(pair.close);
    await appendFetch(pair.poe1, 'poe1');
    await pair.close();
    const whole = { file: POE1_DAY, expected: 10, found: 10, state: 'ok' } as const;
    expect((await verifyPoe1(dataDir)).files).toEqual([whole, NO_ASKS]);

    const db = new Database(join(dataDir, 'state-poe1.db'));
    const lost = db.prepare('DELETE FROM listing_snapshots WHERE result_index = 3').run().changes;
    db.close();
    expect(lost).toBe(1);
    expect(await verifyPoe1(dataDir)).toEqual({
      exit: 1,
      files: [{ ...whole, found: 9, state: 'differs' }, NO_ASKS],
      reason: null,
    });

    const reopened = await openStore({
      dataDir,
      game: 'poe1',
      migrations: fullSchemaFolders(),
      clocks: shortTimerClocks(DAY_AFTER),
      logger: silent,
      settingsSchemas: {},
      tailRepair: false,
    });
    if (!reopened.ok) {
      throw new Error(`open failed: ${reopened.error.code} ${reopened.error.detail}`);
    }
    closers.push(reopened.value.close);
    expect(await reopened.value.rebuild.repair(null)).toEqual({
      files: [
        { file: POE1_DAY, inserted: 1 },
        { file: POE1_DAY, inserted: 0 },
      ],
      refused: [],
      incomplete: null,
    });
    await reopened.value.close();
    expect(await verifyPoe1(dataDir)).toEqual({
      exit: 0,
      files: [whole, NO_ASKS],
      reason: null,
    });
  });

  it('an unclean PoE1 open whose quick_check passes inserts the lost rows of its newest trade-fetch day file', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'ew-store-tail-poe1-'));
    made.push(dataDir);
    const pair = await openTestStorePair(dataDir, { folders: fullSchemaFolders() });
    closers.push(pair.close);
    await appendFetch(pair.poe1, 'poe1');
    await pair.close();
    const db = new Database(join(dataDir, 'state-poe1.db'));
    const lost = db.prepare('DELETE FROM listing_snapshots WHERE result_index >= 7').run().changes;
    db.prepare("UPDATE meta SET value = '0' WHERE key = 'store_clean_shutdown'").run();
    db.close();
    expect(lost).toBe(3);

    const logged: { readonly msg: string; readonly obj: object }[] = [];
    const reopened = await openStore({
      dataDir,
      game: 'poe1',
      migrations: fullSchemaFolders(),
      clocks: shortTimerClocks(DAY_AFTER),
      logger: { ...silent, info: (obj, msg) => logged.push({ msg, obj }) },
      settingsSchemas: {},
      quickCheck: async () => Promise.resolve({ ok: true, value: true }),
    });
    if (!reopened.ok) {
      throw new Error(`open failed: ${reopened.error.code} ${reopened.error.detail}`);
    }
    closers.push(reopened.value.close);
    await expect
      .poll(() => logged.some((line) => line.msg === 'rebuild.tail_repair_done'))
      .toBe(true);
    await reopened.value.close();

    expect(logged.filter((line) => line.msg === 'rebuild.tail_repair_file')).toEqual([
      { msg: 'rebuild.tail_repair_file', obj: { file: POE1_DAY, inserted: 3 } },
      { msg: 'rebuild.tail_repair_file', obj: { file: POE1_DAY, inserted: 0 } },
    ]);
    expect((await verifyPoe1(dataDir)).files).toEqual([
      { file: POE1_DAY, expected: 10, found: 10, state: 'ok' },
      NO_ASKS,
    ]);
  });
});
