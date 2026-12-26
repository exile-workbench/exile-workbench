// @layer unit. TS-DATA-10: every column named like an instant (`_at`, `_at_ms`) is an INTEGER of epoch milliseconds, read from the full migrated schema and a planted one.
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { fullSchemaDb } from './full-schema.ts';
import { migratedMemoryDb } from './migrated-db.ts';
import { columnsOf, INSTANT, instantViolations } from './schema-conventions.ts';

const PLANTED = {
  module: 'planted',
  dir: fileURLToPath(new URL('./fixtures/schema-conventions', import.meta.url)),
} as const;

describe('fitness: an instant is an INTEGER of epoch milliseconds', () => {
  it('every instant-named column of the full migrated schema is INTEGER, every table read', () => {
    const db = fullSchemaDb();
    const columns = columnsOf(db);
    db.close();

    // A walk that read no table would pass vacuously: the runner's own applied_at is a known instant column.
    expect(columns.map((column) => `${column.table}.${column.name}`)).toContain(
      'schema_migrations.applied_at',
    );
    expect(columns.filter((column) => INSTANT.test(column.name)).length).toBeGreaterThan(5);
    expect(instantViolations(columns)).toEqual([]);
  });

  it('a TEXT, a REAL and an ANY instant are named, an INTEGER one and a non-instant TEXT pass', () => {
    const db = migratedMemoryDb([PLANTED]);
    const columns = columnsOf(db).filter((column) => column.table === 'planted');
    db.close();

    // Positive control: the planted table was migrated and read, INTEGER instant included.
    expect(columns.map((column) => column.name)).toContain('kept_at');
    expect(instantViolations(columns)).toEqual([
      'TS-DATA-10: planted.seen_at is TEXT. Fix: an INTEGER of UTC epoch milliseconds',
      'TS-DATA-10: planted.done_at_ms is REAL. Fix: an INTEGER of UTC epoch milliseconds',
      'TS-DATA-10: planted.raw_at is ANY. Fix: an INTEGER of UTC epoch milliseconds',
    ]);
  });
});
