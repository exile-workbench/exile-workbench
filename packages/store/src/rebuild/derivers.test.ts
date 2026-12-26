// @layer unit. S9 R24, AC32: every DERIVERS table carries the pointer and line index columns, and its lookup plans as an index search.
import type Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { fullSchemaDb } from '../../testing/full-schema.ts';
import { absenceSql, type Deriver, type DerivedRow } from './deriver.ts';
import { DERIVERS } from './derivers.ts';

const TableInfoSchema = z.array(z.looseObject({ name: z.string() }));
const PlanSchema = z.array(z.looseObject({ detail: z.string() }));

/** The contract's failures for one deriver, each naming its table and the column or lookup at fault. */
const contractProblems = (db: Database.Database, deriver: Deriver<DerivedRow>): string[] => {
  const columns = new Set(
    TableInfoSchema.parse(db.prepare(`PRAGMA table_info("${deriver.table}")`).all()).map(
      (column) => column.name,
    ),
  );
  const missing = ['archive_file', 'archive_offset', deriver.lineIndexColumn, ...deriver.lookup]
    .filter((column) => !columns.has(column))
    .map((column) => `${deriver.table} has no column ${column}`);
  if (missing.length > 0) {
    return missing;
  }
  const sql = absenceSql(deriver);
  const params = Array.from({ length: deriver.lookup.length + 3 }, () => null);
  const details = PlanSchema.parse(db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...params)).map(
    (step) => step.detail,
  );
  const search = details.find((detail) => detail.startsWith(`SEARCH ${deriver.table} USING`));
  const covered =
    search !== undefined &&
    !details.some((detail) => detail.startsWith('SCAN')) &&
    deriver.lookup.every((column) => search.includes(`${column}=?`));
  return covered
    ? []
    : [`${deriver.table} lookup (${deriver.lookup.join(', ')}) plans ${details.join(' | ')}`];
};

describe('deriver contract', () => {
  it('every DERIVERS table carries archive_file, archive_offset and its line index column, its lookup plans as an index search with no SCAN, and a test deriver whose lookup no index covers fails naming it', () => {
    const db = fullSchemaDb();
    expect(DERIVERS.map((deriver) => deriver.table)).toStrictEqual([
      'listing_snapshots',
      'my_listing_asks',
    ]);
    for (const deriver of DERIVERS) {
      expect(contractProblems(db, deriver)).toStrictEqual([]);
    }

    const [listing] = DERIVERS;
    if (listing === undefined) {
      throw new Error('DERIVERS is empty');
    }
    const uncovered: Deriver<DerivedRow> = { ...listing, lookup: ['origin', 'price_type'] };
    expect(contractProblems(db, uncovered)).toStrictEqual([
      expect.stringMatching(/^listing_snapshots lookup \(origin, price_type\) plans SCAN/u),
    ]);
    const noIndexColumn: Deriver<DerivedRow> = { ...listing, lineIndexColumn: 'line_index' };
    expect(contractProblems(db, noIndexColumn)).toStrictEqual([
      'listing_snapshots has no column line_index',
    ]);
  });
});
