// @layer unit. S9 R17: every registered heavy read answers plain data that structuredClone keeps, checked here and never at run time.
import { isDeepStrictEqual } from 'node:util';
import type Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { fullSchemaDb } from '../../testing/full-schema.ts';
import { CountsByFileSchema } from '../rebuild/counts.ts';
import { HEAVY_READS } from './registry.ts';
import { defineHeavyRead, type HeavyReadRegistry, type RegisteredRead } from './types.ts';

const isPlainObject = (value: object): boolean => {
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
};

// Why `value` is not plain data (null, boolean, finite number, string, arrays and plain objects of those), or null.
const plainFault = (value: unknown, at: string): string | null => {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') {
    return null;
  }
  if (typeof value === 'number') {
    return Number.isFinite(value) ? null : `${at} is ${String(value)}`;
  }
  if (typeof value !== 'object') {
    return `${at} is a ${typeof value}`;
  }
  if (!Array.isArray(value) && !isPlainObject(value)) {
    return `${at} is a ${value.constructor.name}`;
  }
  for (const [key, inner] of Object.entries(value)) {
    const fault = plainFault(inner, `${at}.${key}`);
    if (fault !== null) {
      return fault;
    }
  }
  return null;
};

const cloneFault = (value: unknown): string | null => {
  try {
    return isDeepStrictEqual(structuredClone(value), value) ? null : 'structuredClone changed it';
  } catch (error) {
    return `structuredClone: ${error instanceof Error ? error.message : String(error)}`;
  }
};

// Runs every entry with its sample over `db`: one line per entry whose answer is not plain data, naming it.
const registryFaults = (registry: HeavyReadRegistry, db: Database.Database): string[] =>
  Object.entries(registry).flatMap(([name, read]) => {
    const answer = read.run(db, read.sample);
    const fault = plainFault(answer, 'answer') ?? cloneFault(answer);
    return fault === null ? [] : [`${name}: ${fault}`];
  });

class Row {
  public readonly file = 'a';
}

const seed = (db: Database.Database): void => {
  const insert = db.prepare(
    `INSERT INTO listing_snapshots (ts, league, listing_id, origin, flags, mod_lines, archive_file, archive_offset, archive_length, result_index)
     VALUES (1, 'Standard', ?, 'test', '[]', '[]', ?, 0, 1, 0)`,
  );
  for (const [listing, file] of [
    ['l1', 'trade-2026-10-29.jsonl'],
    ['l2', 'trade-2026-10-29.jsonl'],
    ['l3', 'trade-2026-10-30.jsonl'],
  ] as const) {
    insert.run(listing, file);
  }
};

describe('heavy-read registry', () => {
  it('every entry run with its sample params over the full schema returns plain data that structuredClone keeps deep-equal, and a test entry returning a Map, a class instance or a function fails naming it', () => {
    const db = fullSchemaDb();
    seed(db);
    expect(registryFaults(HEAVY_READS, db)).toEqual([]);

    // S13 R14: the drain's read is registered and its sample ran above over the full schema.
    expect(HEAVY_READS['liquidity.unconsumed']?.name).toBe('liquidity.unconsumed');
    const counts = HEAVY_READS['rebuild.countsByFile'];
    expect(counts?.name).toBe('rebuild.countsByFile');
    expect(CountsByFileSchema.parse(counts?.run(db, counts.sample))).toEqual([
      { file: 'trade-2026-10-29.jsonl', rows: 2 },
      { file: 'trade-2026-10-30.jsonl', rows: 1 },
    ]);

    const bad = (name: string, value: () => unknown): HeavyReadRegistry => {
      const read: RegisteredRead = defineHeavyRead({
        name,
        sample: null,
        params: z.null(),
        run: value,
      });
      return { [name]: read };
    };
    expect(
      registryFaults(
        {
          ...bad('test.map', () => new Map([['a', 1]])),
          ...bad('test.class', () => [new Row()]),
          ...bad('test.function', () => ({ f: () => 1 })),
          ...bad('test.plain', () => ({ rows: [{ file: 'a', rows: 1 }], none: null })),
        },
        db,
      ),
    ).toEqual([
      'test.map: answer is a Map',
      'test.class: answer.0 is a Row',
      'test.function: answer.f is a function',
    ]);
  });

  it('rebuild.countsByFile refuses a table that is missing or has no archive_file before quoting it', () => {
    const db = fullSchemaDb();
    const counts = HEAVY_READS['rebuild.countsByFile'];
    expect(() => counts?.run(db, { table: 'no_such' })).toThrow(/no table no_such/u);
    expect(() => counts?.run(db, { table: 'meta' })).toThrow(/meta has no archive_file/u);
    expect(() => counts?.run(db, { table: 42 })).toThrow(/rebuild\.countsByFile: params refused/u);
  });
});
