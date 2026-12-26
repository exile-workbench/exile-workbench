// @layer module. TS-DATA-11 (test:migrations-append-only): every handed migration matches migrations.lock.json, a changed, an unlocked and a removed one fail by name.
// eslint-disable-next-line no-restricted-imports -- the test reads the real lock and writes planted migration folders
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { migrationFolders } from './migration-folders.ts';
import { lockOf, lockProblems, readLock, type MigrationLock } from './migration-lock.ts';

const root = fileURLToPath(new URL('../../../', import.meta.url));

const plant = (
  planted: string[],
  files: Record<string, string>,
): { root: string; lock: MigrationLock } => {
  const dir = mkdtempSync(join(tmpdir(), 'migration-lock-'));
  planted.push(dir);
  mkdirSync(join(dir, 'm'));
  for (const [name, text] of Object.entries(files)) {
    writeFileSync(join(dir, 'm', name), text);
  }
  return { root: dir, lock: lockOf([{ module: 'm', dir: join(dir, 'm') }], dir) };
};

describe('migrations.lock.json', () => {
  const planted: string[] = [];
  afterEach(() => {
    for (const dir of planted.splice(0)) {
      rmSync(dir, { recursive: true });
    }
  });

  it('holds the hash of every migration the daemon hands the store', () => {
    const locked = readLock(`${root}migrations.lock.json`);

    expect(lockProblems(locked, lockOf(migrationFolders(), root))).toEqual([]);
  });

  it('a changed file, a new unlocked file and a removed file are each named', () => {
    const before = plant(planted, {
      '0001-a.sql': 'CREATE TABLE a (x INTEGER) STRICT;\n',
      '0002-b.sql': 'SELECT 1;\n',
    });
    const after = plant(planted, {
      '0001-a.sql': 'CREATE TABLE a (x TEXT) STRICT;\n',
      '0003-c.sql': 'SELECT 3;\n',
    });
    const dirs = [{ module: 'm', dir: join(after.root, 'm') }];

    expect(lockProblems(before.lock, lockOf(dirs, after.root))).toEqual([
      'm/0001-a.sql: changed after it was locked (a committed migration never changes)',
      'm/0003-c.sql: not in migrations.lock.json (run pnpm migrations:lock to add a new migration)',
      'm/0002-b.sql: locked but gone (a committed migration is never removed)',
    ]);
  });

  it('line ends do not move a hash', () => {
    const lf = plant(planted, { '0001-a.sql': 'SELECT 1;\nSELECT 2;\n' });
    const crlf = plant(planted, { '0001-a.sql': 'SELECT 1;\r\nSELECT 2;\r\n' });

    expect(Object.values(crlf.lock)).toEqual(Object.values(lf.lock));
  });
});
