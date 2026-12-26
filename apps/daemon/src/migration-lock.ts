// The migrations lock (TS-DATA-11): the SHA-256 of every handed migration file, kept in migrations.lock.json at the repo root.
// eslint-disable-next-line no-restricted-imports -- reads the handed migration folders' .sql files to hash them
import { readdirSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { relative } from 'node:path';
import { parseJson } from '@exile-workbench/contracts';
import type { MigrationFolder } from '@exile-workbench/store';
import { z } from 'zod';

/** Repo-relative file path (forward slashes) to its SHA-256, line ends read as LF. */
export type MigrationLock = Readonly<Record<string, string>>;

const hashOf = (path: string): string =>
  createHash('sha256').update(readFileSync(path, 'utf8').replaceAll('\r\n', '\n')).digest('hex');

const LockSchema = z.record(z.string(), z.string());

/** Reads migrations.lock.json. A missing or malformed file throws: that is a broken repo, not a case to handle. */
export const readLock = (path: string): MigrationLock => {
  const parsed = parseJson(readFileSync(path, 'utf8'), LockSchema, 'MigrationLock');
  if (!parsed.ok) {
    throw new Error(`${path}: not a migration lock`);
  }
  return parsed.value;
};

/** Hashes every `.sql` file of the folders, keyed by its path under `root`, sorted by key. */
export const lockOf = (folders: readonly MigrationFolder[], root: string): MigrationLock => {
  const entries = folders.flatMap((folder) =>
    readdirSync(folder.dir)
      .filter((name) => name.endsWith('.sql'))
      .map((name): [string, string] => [
        relative(root, `${folder.dir}/${name}`).replaceAll('\\', '/'),
        hashOf(`${folder.dir}/${name}`),
      ]),
  );
  const byKey = (a: [string, string], b: [string, string]): number => {
    if (a[0] === b[0]) {
      return 0;
    }
    return a[0] < b[0] ? -1 : 1;
  };
  return Object.fromEntries(entries.toSorted(byKey));
};

/** What differs between the lock on disk and the files: a changed, a missing and an unlocked migration. Empty = in step. */
export const lockProblems = (locked: MigrationLock, actual: MigrationLock): string[] => [
  ...Object.entries(actual).flatMap(([file, hash]) => {
    const was = locked[file];
    if (was === undefined) {
      return [
        `${file}: not in migrations.lock.json (run pnpm migrations:lock to add a new migration)`,
      ];
    }
    return was === hash
      ? []
      : [`${file}: changed after it was locked (a committed migration never changes)`];
  }),
  ...Object.keys(locked)
    .filter((file) => actual[file] === undefined)
    .map((file) => `${file}: locked but gone (a committed migration is never removed)`),
];
