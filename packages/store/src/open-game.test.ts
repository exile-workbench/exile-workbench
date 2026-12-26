// @layer module. S25 R1, R2 (AC1): openStore per game on a real temp folder, the file and the archive root named by the game, the stamp judged against the open's game.
// eslint-disable-next-line no-restricted-imports -- the test builds temp data dirs and reads their files back
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import { FakeMonoClock, FakeWallClock, fakeStoreClocks } from '../testing/fake-clocks.ts';
import { M1_FOLDERS } from '../testing/migrated-db.ts';
import type { ArchiveAnswer } from './archive/types.ts';
import type { StoreLogger } from './deps.ts';
import { openStore, type OpenedStore, type StoreOpenOptions } from './open.ts';

const silent = {
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
} as const satisfies StoreLogger;

const answerOf = (): ArchiveAnswer => ({
  v: 1,
  id: 'a1',
  ts: 1,
  durationMs: 5,
  game: 'poe1',
  origin: 'test',
  method: 'GET',
  url: 'https://x.invalid',
  status: 200,
  responseHeaders: {},
  body: '{}',
  bodyBase64: null,
  bodyBytes: 2,
  outcome: 'ok',
});

const sha256 = (path: string): string =>
  createHash('sha256').update(readFileSync(path)).digest('hex');

const optionsFor = (dataDir: string, game: StoreOpenOptions['game']): StoreOpenOptions => ({
  dataDir,
  game,
  migrations: M1_FOLDERS,
  clocks: fakeStoreClocks(new FakeWallClock(1_761_000_000_000), new FakeMonoClock()),
  logger: silent,
  settingsSchemas: {},
});

describe('openStore per game', () => {
  const made: string[] = [];
  const opened: OpenedStore[] = [];

  const tempDataDir = (): string => {
    const dir = mkdtempSync(join(tmpdir(), 'ew-store-game-'));
    made.push(dir);
    return dir;
  };

  afterEach(async () => {
    for (const store of opened.splice(0)) {
      await store.close();
    }
    for (const dir of made.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('game poe1 on an empty folder creates state-poe1.db stamped poe1 and archive\\poe1\\', async () => {
    const dataDir = tempDataDir();

    const store = await openStore(optionsFor(dataDir, 'poe1'));

    expect(store.ok ? 'ok' : store.error.code).toBe('ok');
    if (!store.ok) {
      return;
    }
    opened.push(store.value);
    expect(store.value.health().path).toBe(join(dataDir, 'state-poe1.db'));
    expect(store.value.meta.get('store_game')).toEqual({ ok: true, value: 'poe1' });
    expect(existsSync(join(dataDir, 'state-poe2.db'))).toBe(false);
    const appended = await store.value.archive.appendAnswer(
      'ninja',
      answerOf(),
      new AbortController().signal,
    );
    expect(appended.ok).toBe(true);
    expect(existsSync(join(dataDir, 'archive', 'poe1', 'ninja'))).toBe(true);
    expect(existsSync(join(dataDir, 'archive', 'poe2'))).toBe(false);
  });

  it('game poe1 on a file stamped poe2 answers store.wrong_game naming the path, "poe2" and poe1 with the file\'s sha256 unchanged', async () => {
    const dataDir = tempDataDir();
    const path = join(dataDir, 'state-poe1.db');
    const planted = new Database(path);
    planted.exec(
      "CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at INTEGER NOT NULL) STRICT, WITHOUT ROWID; INSERT INTO meta VALUES ('store_game', 'poe2', 0);",
    );
    planted.close();
    const before = sha256(path);

    const refused = await openStore(optionsFor(dataDir, 'poe1'));

    expect(refused.ok ? 'ok' : refused.error).toEqual({
      code: 'store.wrong_game',
      detail: `${path} is stamped "poe2", not poe1`,
    });
    expect(sha256(path)).toBe(before);
  });

  it('game poe2 on a file stamped poe1 answers store.wrong_game, the reverse holds too', async () => {
    const dataDir = tempDataDir();
    const first = await openStore(optionsFor(dataDir, 'poe1'));
    expect(first.ok).toBe(true);
    if (first.ok) {
      await first.value.close();
    }
    const path = join(dataDir, 'state-poe2.db');
    // A poe1-stamped file under the poe2 name: the open must judge the stamp, not the name.
    const copy = new Database(join(dataDir, 'state-poe1.db'), { readonly: true });
    await copy.backup(path);
    copy.close();
    const before = sha256(path);

    const refused = await openStore(optionsFor(dataDir, 'poe2'));

    expect(refused.ok ? 'ok' : refused.error).toEqual({
      code: 'store.wrong_game',
      detail: `${path} is stamped "poe1", not poe2`,
    });
    expect(sha256(path)).toBe(before);
  });
});
