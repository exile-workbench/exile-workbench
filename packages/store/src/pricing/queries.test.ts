// @layer unit. S5 R13, R14, R16: price_checks rows commit as handed, the 48 h cache reads exactly R14's filter.
import type Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { itemHash, LeagueIdSchema } from '@exile-workbench/contracts';
import { M1_FOLDERS, migratedMemoryDb } from '../../testing/migrated-db.ts';
import { insertAskOp, queryCached, type AskRecord, type CachedQuery } from './queries.ts';

const NOW = Date.UTC(2026, 9, 26, 12, 0, 0);
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const WINDOW_MS = 172_800_000;
const LEAGUE = LeagueIdSchema.parse('Rise of the Abyssal');
const RUNG0 = 'rung0-ring';
const OWN_KEY = 'own-key-k';
const QUERY: CachedQuery = {
  league: LEAGUE,
  rung0Hash: RUNG0,
  windowMs: WINDOW_MS,
  rulesV: 1,
  ownKey: OWN_KEY,
} as const;

const rungsAnswer = (count: number): string =>
  JSON.stringify({
    runId: `run-${String(count)}`,
    rungs: Array.from({ length: count }, (_, i) => ({
      droppedId: `stat.${String(i)}`,
      droppedText: `mod ${String(i)}`,
      totalBefore: 10 * (i + 1),
      totalAfter: 10 * (i + 1) + 5,
      droppedKey: `nt:mod${String(i)}#T1`,
    })),
  });

const askRun = (overrides: Partial<AskRecord> = {}): AskRecord => ({
  kind: 'run',
  ts: NOW,
  runId: 'run-1',
  replayOf: null,
  league: LEAGUE,
  origin: 'panel',
  itemHash: itemHash('Sapphire Ring'),
  itemText: 'Sapphire Ring',
  rung0Hash: RUNG0,
  category: 'ring',
  status: 'ok',
  answer: rungsAnswer(1),
  answerV: 1,
  refusal: null,
  searches: 1,
  fetches: 1,
  rulesV: 1,
  ownKey: OWN_KEY,
  ...overrides,
});

const record = (db: Database.Database, rec: AskRecord): void => {
  insertAskOp(rec).run(db);
};

const CountSchema = z.object({ n: z.number() });

describe('pricing queries', () => {
  it('two run rows with the same run_id both commit', () => {
    const db = migratedMemoryDb(M1_FOLDERS);
    record(db, askRun({ runId: 'run-same' }));
    record(db, askRun({ runId: 'run-same', ts: NOW + 1 }));
    const counted = CountSchema.parse(
      db.prepare("SELECT count(*) AS n FROM price_checks WHERE run_id = 'run-same'").get(),
    );
    expect(counted.n).toBe(2);
  });

  it('an ok run 47 h 59 min old hits and one 48 h 1 min old, a replay and a no-market run miss', () => {
    const hitDb = migratedMemoryDb(M1_FOLDERS);
    const answer = rungsAnswer(2);
    record(hitDb, askRun({ ts: NOW - (47 * HOUR + 59 * MINUTE), answer }));
    expect(queryCached(hitDb, QUERY, NOW)).toEqual({
      ok: true,
      value: {
        rowId: 1,
        ts: NOW - (47 * HOUR + 59 * MINUTE),
        answer,
        answerV: 1,
        status: 'ok',
        fromMemory: false,
        origin: 'panel',
      },
    });

    const missDb = migratedMemoryDb(M1_FOLDERS);
    record(missDb, askRun({ ts: NOW - (48 * HOUR + MINUTE) }));
    record(missDb, askRun({ kind: 'replay', replayOf: 1, answer: null, answerV: null }));
    record(missDb, askRun({ status: 'no-market' }));
    expect(queryCached(missDb, QUERY, NOW)).toEqual({ ok: true, value: null });
  });

  it('a row 2 min ahead of now misses', () => {
    const db = migratedMemoryDb(M1_FOLDERS);
    record(db, askRun({ ts: NOW + 2 * MINUTE }));
    expect(queryCached(db, QUERY, NOW)).toEqual({ ok: true, value: null });
  });

  it('a throwing read connection returns Err store.read and never a miss', () => {
    const db = migratedMemoryDb(M1_FOLDERS);
    record(db, askRun());
    db.close();
    const answer = queryCached(db, QUERY, NOW);
    expect(answer.ok).toBe(false);
    if (!answer.ok) {
      expect(answer.error.code).toBe('store.read');
      expect(answer.error.detail).not.toBe('');
    }
  });

  it('3 runs with 2, 0 and 4 rungs give 6 json_each rows carrying league, category, totalBefore and totalAfter', () => {
    const db = migratedMemoryDb(M1_FOLDERS);
    record(db, askRun({ answer: rungsAnswer(2), category: 'ring' }));
    record(db, askRun({ answer: rungsAnswer(0), category: 'amulet' }));
    record(db, askRun({ answer: rungsAnswer(4), category: 'belt' }));
    const rows = z
      .array(
        z.object({
          league: z.string(),
          category: z.string(),
          totalBefore: z.number(),
          totalAfter: z.number(),
        }),
      )
      .parse(
        db
          .prepare(
            `SELECT p.league AS league, p.category AS category,
                    json_extract(r.value, '$.totalBefore') AS totalBefore,
                    json_extract(r.value, '$.totalAfter') AS totalAfter
             FROM price_checks p, json_each(p.answer, '$.rungs') r
             WHERE p.kind = 'run'
             ORDER BY p.id, r.key`,
          )
          .all(),
      );
    expect(rows).toHaveLength(6);
    expect(rows.map((row) => row.category)).toEqual([
      'ring',
      'ring',
      'belt',
      'belt',
      'belt',
      'belt',
    ]);
    expect(rows.every((row) => row.league === LEAGUE)).toBe(true);
    expect(rows[5]).toMatchObject({ totalBefore: 40, totalAfter: 45 });
  });
});

describe('price queries', () => {
  it('queryCached filters rules_v and own_key beside the S5 members and keeps the 48 h window and the 60 s future clamp', () => {
    const db = migratedMemoryDb(M1_FOLDERS);
    record(db, askRun({ ts: NOW - (47 * HOUR + 59 * MINUTE) }));
    expect(queryCached(db, QUERY, NOW)).toMatchObject({ ok: true, value: { rowId: 1 } });
    expect(queryCached(db, { ...QUERY, rulesV: 2 }, NOW)).toEqual({ ok: true, value: null });
    expect(queryCached(db, { ...QUERY, ownKey: 'own-key-k-prime' }, NOW)).toEqual({
      ok: true,
      value: null,
    });

    const edges = migratedMemoryDb(M1_FOLDERS);
    record(edges, askRun({ ts: NOW - (48 * HOUR + MINUTE) }));
    record(edges, askRun({ ts: NOW + 2 * MINUTE }));
    record(edges, askRun({ rulesV: null }));
    record(edges, askRun({ ownKey: null }));
    expect(queryCached(edges, QUERY, NOW)).toEqual({ ok: true, value: null });
    record(edges, askRun({ ts: NOW + MINUTE }));
    expect(queryCached(edges, QUERY, NOW)).toMatchObject({ ok: true, value: { rowId: 5 } });
  });

  it('insertAskOp writes rules_v and own_key from the record, NULL when the record holds null', () => {
    const db = migratedMemoryDb(M1_FOLDERS);
    record(db, askRun());
    record(db, askRun({ kind: 'refused', rulesV: null, ownKey: null }));
    const KeySchema = z.object({ rules_v: z.number().nullable(), own_key: z.string().nullable() });
    const keys = db.prepare('SELECT rules_v, own_key FROM price_checks ORDER BY id').all();
    expect(z.array(KeySchema).parse(keys)).toEqual([
      { rules_v: 1, own_key: OWN_KEY },
      { rules_v: null, own_key: null },
    ]);
  });
});
