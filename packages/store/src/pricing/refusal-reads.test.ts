// @layer unit. S19 R15: the refused checks newest first and one check's text, read on the handed connection.
import type Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { itemHash, LeagueIdSchema } from '@exile-workbench/contracts';
import { M1_FOLDERS, migratedMemoryDb } from '../../testing/migrated-db.ts';
import { defineHeavyRead } from '../read-worker/types.ts';
import { insertAskOp, type AskRecord } from './queries.ts';
import {
  CHECK_TEXT,
  CheckTextAnswerSchema,
  REFUSED_CHECKS,
  RefusedCheckSchema,
  RefusedChecksAnswerSchema,
  type CheckText,
  type RefusedCheck,
} from './refusal-reads.ts';

const NOW = Date.UTC(2026, 9, 30, 12, 0, 0);
const LEAGUE = LeagueIdSchema.parse('Rise of the Abyssal');

const ask = (overrides: Partial<AskRecord>): AskRecord => ({
  kind: 'run',
  ts: NOW,
  runId: 'run-1',
  replayOf: null,
  league: LEAGUE,
  origin: 'panel',
  itemHash: itemHash('Sapphire Ring'),
  itemText: 'Sapphire Ring',
  rung0Hash: 'rung0-ring',
  category: 'ring',
  status: 'ok',
  answer: '{}',
  answerV: 1,
  refusal: null,
  searches: 1,
  fetches: 1,
  rulesV: 1,
  ownKey: 'own-key-k',
  ...overrides,
});

const refused = (ts: number, itemText: string, refusal: string): AskRecord =>
  ask({
    kind: 'refused',
    ts,
    runId: null,
    itemText,
    itemHash: itemHash(itemText),
    rung0Hash: null,
    category: null,
    status: null,
    answer: null,
    answerV: null,
    refusal,
    searches: 0,
    fetches: 0,
  });

// Rows 1-6: two runs, three refused of two reasons (rows 4 and 5 share a ts), one hung up newer than all.
const seeded = (): Database.Database => {
  const db = migratedMemoryDb(M1_FOLDERS);
  const rows: AskRecord[] = [
    ask({ ts: NOW - 5000, runId: 'run-a' }),
    refused(NOW - 4000, 'Grand Spectrum', 'unique_jewel'),
    ask({ ts: NOW - 3000, runId: 'run-b' }),
    refused(NOW - 2000, 'Vaal Tablet', 'unique_tablet'),
    refused(NOW - 2000, 'Ancient Tablet', 'unique_tablet'),
    ask({ kind: 'hung_up', ts: NOW, runId: null, status: null, answer: null, answerV: null }),
  ];
  for (const rec of rows) {
    insertAskOp(rec).run(db);
  }
  return db;
};

describe('refusal reads', () => {
  it("refusedChecks over 2 runs and 3 refused rows of two reasons answers the 3 refused rows newest first with id, ts, refusal and item text, checkText answers one row's text, ts and refusal and null for an unknown id, both answers parse with their answer schemas and survive structuredClone unchanged, and the registered reads refuse a params value their params schema rejects", () => {
    const db = seeded();

    const checks = REFUSED_CHECKS.run(db, { limit: 10 });
    const expected: RefusedCheck[] = [
      { id: 5, ts: NOW - 2000, refusal: 'unique_tablet', itemText: 'Ancient Tablet' },
      { id: 4, ts: NOW - 2000, refusal: 'unique_tablet', itemText: 'Vaal Tablet' },
      { id: 2, ts: NOW - 4000, refusal: 'unique_jewel', itemText: 'Grand Spectrum' },
    ];
    expect(checks).toEqual(expected);
    expect(REFUSED_CHECKS.run(db, { limit: 2 })).toEqual(expected.slice(0, 2));
    expect(RefusedChecksAnswerSchema.parse(checks)).toEqual(expected);
    expect(() => RefusedCheckSchema.parse({ ...expected[0], answer: '{}' })).toThrow();
    expect(structuredClone(checks)).toEqual(checks);

    const text = CHECK_TEXT.run(db, { id: 4 });
    const expectedText: CheckText = {
      id: 4,
      ts: NOW - 2000,
      kind: 'refused',
      refusal: 'unique_tablet',
      itemText: 'Vaal Tablet',
    };
    expect(text).toEqual(expectedText);
    expect(CHECK_TEXT.run(db, { id: 1 })).toEqual({
      id: 1,
      ts: NOW - 5000,
      kind: 'run',
      refusal: null,
      itemText: 'Sapphire Ring',
    });
    expect(CHECK_TEXT.run(db, { id: 6 })?.kind).toBe('hung_up');
    expect(CHECK_TEXT.run(db, { id: 99 })).toBeNull();
    expect(CheckTextAnswerSchema.parse(text)).toEqual(expectedText);
    expect(CheckTextAnswerSchema.parse(null)).toBeNull();
    expect(structuredClone(text)).toEqual(text);

    const refusedReg = defineHeavyRead(REFUSED_CHECKS);
    const textReg = defineHeavyRead(CHECK_TEXT);
    expect(refusedReg.name).toBe('price.refused-checks');
    expect(textReg.name).toBe('price.check-text');
    expect(RefusedChecksAnswerSchema.parse(refusedReg.run(db, refusedReg.sample))).toHaveLength(3);
    expect(CheckTextAnswerSchema.parse(textReg.run(db, textReg.sample))).not.toBeNull();
    expect(() => refusedReg.run(db, { limit: 0 })).toThrow(/price\.refused-checks: params refused/);
    expect(() => refusedReg.run(db, { limit: 10_001 })).toThrow(/params refused/);
    expect(() => refusedReg.run(db, { limit: 10, extra: 1 })).toThrow(/params refused/);
    expect(() => textReg.run(db, { id: 'x' })).toThrow(/price\.check-text: params refused/);
  });
});
