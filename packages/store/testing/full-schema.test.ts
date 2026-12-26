// @layer unit. S9 R32: the full-schema helper migrates every MODULE_TABLES module, its table set equals their union.
import { describe, expect, it } from 'vitest';
import { MODULE_TABLES } from '../src/generated/module-tables.ts';
import { fullSchemaDb, fullSchemaFolders } from './full-schema.ts';

type TableListRow = { name: string; type: string };

const byCodeUnit = (a: string, b: string): number => (a < b ? -1 : Number(a > b));

describe('full schema', () => {
  it('the folders of every MODULE_TABLES module migrate to a schema whose table set equals the union of MODULE_TABLES', () => {
    expect(fullSchemaFolders().map((folder) => folder.module)).toEqual(Object.keys(MODULE_TABLES));

    const db = fullSchemaDb();
    const tables = db
      .prepare<[], TableListRow>("SELECT name, type FROM pragma_table_list WHERE schema = 'main'")
      .all()
      .filter(
        (row) =>
          row.type === 'table' &&
          !row.name.startsWith('sqlite_') &&
          row.name !== 'schema_migrations',
      )
      .map((row) => row.name);
    db.close();

    const expected: readonly string[] = Object.values(MODULE_TABLES).flat();
    expect(tables.toSorted(byCodeUnit)).toEqual(expected.toSorted(byCodeUnit));
  });
});
