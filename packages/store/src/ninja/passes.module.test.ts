// @layer module (SQLite and the real statement guard are the subject). S17 R15, R16: the cold move inside insertPass, a
// league's payloads past its newest 7 become '' through the writer connection guarded by MUTABLE_TABLES (S9 R2).
import type Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { FakeMonoClock, FakeWallClock, fakeStoreClocks } from '../../testing/fake-clocks.ts';
import { fullSchemaDb } from '../../testing/full-schema.ts';
import { MemoryArchive } from '../../testing/memory-archive.ts';
import { createAppender } from '../archive/appender.ts';
import type { StoreLogger } from '../deps.ts';
import { MUTABLE_TABLES, type MutableTable } from '../mutable-tables.ts';
import { guardWriterDb } from '../writer/guarded-db.ts';
import { StatementRefused } from '../writer/statement-guard.ts';
import { createWriter } from '../writer/writer.ts';
import { createNinjaStore, type NinjaPassInsert, type NinjaStore } from './passes.ts';

const NOW = Date.UTC(2026, 9, 31, 12, 0, 0);
const silent = {
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
} as const satisfies StoreLogger;

const pass = (league: string, n: number): NinjaPassInsert => ({
  league,
  ts: NOW + n,
  first_download_ms: NOW + n - 5_000,
  currency_sha256: 'e'.repeat(64),
  divine_chaos: 10.67,
  exalted_per_divine: 761.1,
  types: '["Currency"]',
  missing: '[]',
  parts: '{}',
  prices_v: 2,
  prices: `{"prices":"${league} ${String(n)}"}`,
  payload: `{"payload":"${league} ${String(n)}"}`,
});

type Harness = {
  readonly raw: Database.Database;
  readonly ninja: NinjaStore;
  readonly insert: (row: NinjaPassInsert) => ReturnType<NinjaStore['insertPass']>;
};

/** The writer over the full schema, its connection behind the real statement guard with `list`. */
const harness = (list: readonly MutableTable[]): Harness => {
  const mono = new FakeMonoClock();
  const clocks = fakeStoreClocks(new FakeWallClock(NOW), mono);
  const raw = fullSchemaDb();
  const appender = createAppender({
    fs: new MemoryArchive(mono),
    clocks,
    logger: silent,
    onResult: () => undefined,
  });
  const writer = createWriter({ db: guardWriterDb(raw, list), appender, clocks, logger: silent });
  const ninja = createNinjaStore({ writer, readDb: raw });
  return {
    raw,
    ninja,
    insert: async (row) => {
      const result = ninja.insertPass(row);
      await mono.advanceAsync(0);
      return result;
    },
  };
};

type Row = {
  readonly id: number;
  readonly league: string;
  readonly prices: string;
  readonly payload: string;
};

const rows = (raw: Database.Database): Row[] =>
  raw.prepare<[], Row>('SELECT id, league, prices, payload FROM ninja_passes ORDER BY id').all();

describe('ninja passes cold move', () => {
  it('the 9th pass of league A over 8 rows of A and 2 of B empties rows 1 and 2 of A, keeps rows 3 to 9 and every prices column, leaves B untouched, through the real statement guard', async () => {
    const h = harness(MUTABLE_TABLES);
    for (let n = 1; n <= 8; n += 1) {
      expect((await h.insert(pass('A', n))).ok).toBe(true);
    }
    await h.insert(pass('B', 1));
    await h.insert(pass('B', 2));
    const before = rows(h.raw);

    const ninth = await h.insert(pass('A', 9));

    expect(ninth).toEqual({ ok: true, value: { id: 11 } });
    const after = rows(h.raw);
    expect(after.map((r) => r.prices)).toEqual([
      ...before.map((r) => r.prices),
      '{"prices":"A 9"}',
    ]);
    const ofA = after.filter((r) => r.league === 'A');
    expect(ofA.map((r) => r.payload)).toEqual([
      '',
      '',
      ...[3, 4, 5, 6, 7, 8, 9].map((n) => `{"payload":"A ${String(n)}"}`),
    ]);
    expect(after.filter((r) => r.league === 'B')).toEqual(before.filter((r) => r.league === 'B'));
    // The 8th insert already moved row 1: each pass moves only the rows past 7.
    expect(before.find((r) => r.id === 1)?.payload).toBe('');
    expect(before.find((r) => r.id === 2)?.payload).toBe('{"payload":"A 2"}');
  });

  it('without the mutable entry the guard refuses the update and insertPass answers Err with no row inserted, and a bound value or NULL for payload is refused', async () => {
    const h = harness(MUTABLE_TABLES.filter((t) => t.table !== 'ninja_passes'));

    const result = await h.insert(pass('A', 1));

    expect(result.ok).toBe(false);
    expect(rows(h.raw)).toEqual([]);

    const guarded = guardWriterDb(fullSchemaDb(), MUTABLE_TABLES);
    const refuses = (text: string): boolean => {
      try {
        guarded.prepare(text);
        return false;
      } catch (error) {
        return error instanceof StatementRefused;
      }
    };
    expect(refuses('UPDATE "ninja_passes" SET "payload" = ? WHERE "league" = ?')).toBe(true);
    expect(refuses('UPDATE "ninja_passes" SET "payload" = NULL WHERE "league" = ?')).toBe(true);
    expect(refuses(`UPDATE "ninja_passes" SET "prices" = '' WHERE "league" = ?`)).toBe(true);
    // Positive control: R15's statement is admitted.
    expect(
      refuses(
        `UPDATE "ninja_passes" SET "payload" = '' WHERE "league" = ? AND "payload" <> '' AND "id" NOT IN (SELECT "id" FROM "ninja_passes" WHERE "league" = ? ORDER BY "ts" DESC, "id" DESC LIMIT 7)`,
      ),
    ).toBe(false);
  });
});
