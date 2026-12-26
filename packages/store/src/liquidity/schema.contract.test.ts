// @layer unit. S13 R1: the liquidity schema, its one mutable entry and the guard over the append-only tables, AC1-AC2.
import type Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { fullSchemaDb } from '../../testing/full-schema.ts';
import { MUTABLE_TABLES } from '../mutable-tables.ts';
import { guardWriterDb } from '../writer/guarded-db.ts';
import { StatementRefused } from '../writer/statement-guard.ts';

const TableListSchema = z.array(z.object({ name: z.string(), strict: z.number(), wr: z.number() }));
const ColumnsSchema = z.array(
  z.object({ name: z.string(), type: z.string(), notnull: z.number(), pk: z.number() }),
);
const IndexListSchema = z.array(
  z.object({ name: z.string(), unique: z.number(), origin: z.string() }),
);
const IndexInfoSchema = z.array(z.object({ name: z.string() }));

const tableOf = (
  db: Database.Database,
  name: string,
): z.output<typeof TableListSchema>[number] | undefined =>
  TableListSchema.parse(db.pragma('table_list')).find((row) => row.name === name);

const columnLabel = (row: z.output<typeof ColumnsSchema>[number]): string => {
  const notNull = row.notnull === 1 ? ' NOT NULL' : '';
  const key = row.pk > 0 ? ` pk${String(row.pk)}` : '';
  return `${row.name} ${row.type}${notNull}${key}`;
};

const columnsOf = (db: Database.Database, name: string): string[] =>
  ColumnsSchema.parse(db.pragma(`table_info("${name}")`)).map(columnLabel);

const indexesOf = (db: Database.Database, name: string): Record<string, string[]> =>
  Object.fromEntries(
    IndexListSchema.parse(db.pragma(`index_list("${name}")`))
      .filter((row) => row.origin === 'c')
      .map((row) => [
        row.name,
        IndexInfoSchema.parse(db.pragma(`index_info("${row.name}")`)).map((info) => info.name),
      ]),
  );

const uniqueIndexes = (db: Database.Database, name: string): string[] =>
  IndexListSchema.parse(db.pragma(`index_list("${name}")`))
    .filter((row) => row.unique === 1 && row.origin !== 'pk')
    .map((row) => row.name);

const refusal = (run: () => unknown): StatementRefused | null => {
  try {
    run();
    return null;
  } catch (error) {
    return error instanceof StatementRefused ? error : null;
  }
};

describe('liquidity schema', () => {
  it("the fully migrated schema holds mod_liquidity WITHOUT ROWID, liquidity_samples and liquidity_runs STRICT with the spec's columns, nullability and indexes, MUTABLE_TABLES holds the mod_liquidity entry and no entry for liquidity_samples or liquidity_runs", () => {
    const db = fullSchemaDb();

    expect(
      ['mod_liquidity', 'liquidity_samples', 'liquidity_runs'].map((name) => tableOf(db, name)),
    ).toEqual([
      expect.objectContaining({ name: 'mod_liquidity', strict: 1, wr: 1 }),
      expect.objectContaining({ name: 'liquidity_samples', strict: 1, wr: 0 }),
      expect.objectContaining({ name: 'liquidity_runs', strict: 1, wr: 0 }),
    ]);
    expect(columnsOf(db, 'mod_liquidity')).toEqual([
      'league TEXT NOT NULL pk1',
      'category TEXT NOT NULL pk2',
      'stat_id TEXT NOT NULL pk3',
      'drop_ratio_ewma REAL NOT NULL',
      'samples INTEGER NOT NULL',
      'updated_at INTEGER NOT NULL',
    ]);
    expect(columnsOf(db, 'liquidity_samples')).toEqual([
      'id INTEGER pk1',
      'gen INTEGER NOT NULL',
      'ts INTEGER NOT NULL',
      'league TEXT NOT NULL',
      'category TEXT NOT NULL',
      'stat_id TEXT NOT NULL',
      'ratio REAL NOT NULL',
      'total_before INTEGER',
      'total_after INTEGER',
      'accepted INTEGER NOT NULL',
      'source TEXT NOT NULL',
      'check_id INTEGER',
      'rebase_of INTEGER',
      'learned_at INTEGER NOT NULL',
    ]);
    expect(columnsOf(db, 'liquidity_runs')).toEqual([
      'id INTEGER pk1',
      'gen INTEGER NOT NULL',
      'check_id INTEGER',
      'kind TEXT NOT NULL',
      'rungs INTEGER NOT NULL',
      'samples INTEGER NOT NULL',
      'at INTEGER NOT NULL',
      'detail TEXT',
    ]);
    expect(indexesOf(db, 'liquidity_samples')).toEqual({
      liquidity_samples_gen_key_accepted_id_idx: [
        'gen',
        'league',
        'category',
        'stat_id',
        'accepted',
        'id',
      ],
    });
    expect(indexesOf(db, 'liquidity_runs')).toEqual({
      liquidity_runs_gen_check_id_idx: ['gen', 'check_id'],
    });
    expect(
      ['mod_liquidity', 'liquidity_samples', 'liquidity_runs'].flatMap((name) =>
        uniqueIndexes(db, name),
      ),
    ).toEqual([]);
    const anyText: unknown = expect.any(String);
    expect(MUTABLE_TABLES.filter((entry) => entry.table.includes('liquidity'))).toEqual([
      {
        table: 'mod_liquidity',
        set: [
          { column: 'drop_ratio_ewma', value: 'any' },
          { column: 'samples', value: 'any' },
          { column: 'updated_at', value: 'any' },
        ],
        delete: true,
        why: anyText,
      },
    ]);
  });

  it('on a guarded full-schema database an op preparing UPDATE "liquidity_samples" SET "accepted" = 1 throws StatementRefused, and DELETE FROM "liquidity_runs" too, while the mod_liquidity upsert and DELETE FROM "mod_liquidity" are admitted', () => {
    const db = guardWriterDb(fullSchemaDb(), MUTABLE_TABLES);
    const upsert =
      'INSERT INTO "mod_liquidity" ("league", "category", "stat_id", "drop_ratio_ewma", "samples", "updated_at") VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT ("league", "category", "stat_id") DO UPDATE SET "drop_ratio_ewma" = "excluded"."drop_ratio_ewma", "samples" = "excluded"."samples", "updated_at" = "excluded"."updated_at"';

    expect(
      refusal(() => db.prepare('UPDATE "liquidity_samples" SET "accepted" = 1')),
    ).toBeInstanceOf(StatementRefused);
    expect(refusal(() => db.prepare('DELETE FROM "liquidity_runs"'))).toBeInstanceOf(
      StatementRefused,
    );
    expect(
      refusal(() => db.prepare(upsert).run('L', 'Ring', 'explicit.stat_1', 2, 1, 1)),
    ).toBeNull();
    expect(refusal(() => db.prepare('DELETE FROM "mod_liquidity"').run())).toBeNull();
  });
});
