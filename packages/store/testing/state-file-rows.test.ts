// @layer unit. seedEveryTable fills every table the real migrations made and dumpDatabase compares two copies.
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { migratedStateFile } from './create-test-store.ts';
import { fullSchemaDb } from './full-schema.ts';
import { dumpDatabase, seedEveryTable } from './state-file-rows.ts';

describe('state file rows', () => {
  it('seeds three rows into every table of the fully migrated schema (schema_migrations keeps its own rows too), the last row NULL in a nullable non-key column, and two seeded copies dump equal', () => {
    const first = fullSchemaDb();
    const second = fullSchemaDb();
    const tables = seedEveryTable(first, 3);
    seedEveryTable(second, 3);
    const dump = dumpDatabase(first);
    first.close();

    expect(tables).toContain('price_checks');
    expect(tables).toContain('meta');
    expect(Object.keys(dump.rows)).toEqual(tables);
    for (const table of tables) {
      expect(dump.rows[table]?.length, table).toBeGreaterThanOrEqual(3);
    }
    expect(dump.rows['price_checks']).toHaveLength(3);
    expect(dump.rows['price_checks']?.[2]).toMatchObject({ status: null });
    expect(dump.schema.length).toBeGreaterThan(tables.length);
    expect(dumpDatabase(second)).toEqual(dump);
    second.close();
  });

  it('a dump of a copy with one changed row differs from the seeded original', () => {
    const original = fullSchemaDb();
    const changed = fullSchemaDb();
    seedEveryTable(original, 2);
    seedEveryTable(changed, 2);
    const run = changed.prepare("UPDATE meta SET value = 'changed' WHERE key = 'meta.key.0'").run();

    expect(run.changes).toBe(1);

    expect(dumpDatabase(changed)).not.toEqual(dumpDatabase(original));
    original.close();
    changed.close();
  });

  it('migratedStateFile answers a state file equal to the migrated database, and a write to one copy reaches no other', () => {
    const migrated = fullSchemaDb();
    const file = migratedStateFile();
    const opened = new Database(file);
    file.fill(0);
    const next = new Database(migratedStateFile());

    expect(dumpDatabase(opened)).toEqual(dumpDatabase(migrated));
    expect(dumpDatabase(next)).toEqual(dumpDatabase(migrated));
    next.close();
    opened.close();
    migrated.close();
  });

  it('refuses a database with no table: the rows go only into a schema the real migrations made', () => {
    const empty = new Database(':memory:');
    expect(() => seedEveryTable(empty, 1)).toThrow(
      'seedEveryTable: no table, apply the real migrations first',
    );
    empty.close();
  });
});
