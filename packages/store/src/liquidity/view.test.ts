// @layer unit. S13 R21, R40, AC22: the liquidity view and the progress read over the full schema.
import type Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { fullSchemaDb } from '../../testing/full-schema.ts';
import { INSERT_RUN_SQL, UPSERT_ROW_SQL } from './learn-op.ts';
import { readProgress, readView } from './view.ts';

/** Counts the statements the connection prepares. */
const counting = (db: Database.Database): { db: Database.Database; prepared: () => number } => {
  let n = 0;
  const prepare = db.prepare.bind(db);
  const spy = new Proxy(db, {
    get: (target, key) => {
      const value: unknown = Reflect.get(target, key);
      return key === 'prepare'
        ? (sql: string) => {
            n += 1;
            return prepare(sql);
          }
        : value;
    },
  });
  return { db: spy, prepared: () => n };
};

describe('liquidity view', () => {
  it('mod_liquidity holding (L, Ring, explicit.stat_1) at ewma 4 samples 2 answers that row for (L, Ring) and no row of another league or category, and a null category answers an empty map with no statement run', () => {
    const db = fullSchemaDb();
    const upsert = db.prepare(UPSERT_ROW_SQL);
    upsert.run('L', 'Ring', 'explicit.stat_1', 4, 2, 1);
    upsert.run('L', 'Amulet', 'explicit.stat_2', 5, 3, 1);
    upsert.run('M', 'Ring', 'explicit.stat_3', 6, 4, 1);
    const spy = counting(db);

    expect(readView(db, 'L', 'Ring')).toEqual(
      new Map([['explicit.stat_1', { ewma: 4, samples: 2 }]]),
    );
    expect(readView(spy.db, 'L', null)).toEqual(new Map());
    expect(spy.prepared()).toBe(0);
  });
});

describe('liquidity progress', () => {
  it("an empty liquidity_runs answers generation 1, last check 0 and 0 unreadable, and two generations answer the newer one's largest check_id and its unreadable count only", () => {
    const db = fullSchemaDb();
    expect(readProgress(db)).toEqual({ gen: 1, lastCheckId: 0, unreadable: 0 });

    const insert = db.prepare(INSERT_RUN_SQL);
    insert.run(1, 9, 'learned', 1, 1, 1, null);
    insert.run(1, 10, 'unreadable', 0, 0, 1, 'x');
    insert.run(1, 11, 'unreadable', 0, 0, 1, 'x');
    insert.run(2, null, 'rebuild', 0, 0, 1, '{}');
    insert.run(2, 4, 'learned', 1, 1, 1, null);
    insert.run(2, 6, 'unreadable', 0, 0, 1, 'x');
    expect(readProgress(db)).toEqual({ gen: 2, lastCheckId: 6, unreadable: 1 });
  });
});
