// @layer unit. S9 R41 / AC61: the store's better-sqlite3 runs the SQLite sqlite.json records, with every schema option, on the backup program's major.minor.
import { readFixture } from '@exile-workbench/config/testing';
import { parseJson } from '@exile-workbench/contracts';
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import manifest from '../package.json' with { type: 'json' };

const SqliteFixtureSchema = z.strictObject({
  store: z.strictObject({
    package: z.literal('better-sqlite3'),
    version: z.string(),
    sqlite: z.string(),
  }),
  backup: z.strictObject({
    crate: z.literal('rusqlite'),
    version: z.string(),
    sys: z.string(),
    sqlite: z.string(),
  }),
  schemaOptions: z.array(z.string()).min(1),
});

type SqliteFixture = z.infer<typeof SqliteFixtureSchema>;

const readSqliteFixture = (): SqliteFixture => {
  const parsed = parseJson(
    readFixture('packages/contracts/fixtures/backup/sqlite.json'),
    SqliteFixtureSchema,
    'sqlite.json',
  );
  if (!parsed.ok) {
    throw new Error(`sqlite.json is off its shape: ${JSON.stringify(parsed.error)}`);
  }
  return parsed.value;
};

const majorMinor = (version: string): string => version.split('.').slice(0, 2).join('.');

const VersionRowSchema = z.strictObject({ v: z.string() });
const OptionRowSchema = z.strictObject({ compile_options: z.string() });

describe('sqlite version', () => {
  it('better-sqlite3 runs the store SQLite of sqlite.json, the store manifest pins that better-sqlite3, compile_options hold every schemaOptions entry and the store and backup major.minor are equal', () => {
    const fixture = readSqliteFixture();
    const db = new Database(':memory:');
    try {
      const version = VersionRowSchema.parse(db.prepare('select sqlite_version() as v').get());
      expect(version.v).toBe(fixture.store.sqlite);
      const options = z.array(OptionRowSchema).parse(db.pragma('compile_options'));
      expect(options.map((o) => o.compile_options)).toEqual(
        expect.arrayContaining(fixture.schemaOptions),
      );
    } finally {
      db.close();
    }
    expect(manifest.dependencies['better-sqlite3']).toBe(fixture.store.version);
    expect(majorMinor(fixture.backup.sqlite)).toBe(majorMinor(fixture.store.sqlite));
  });
});
