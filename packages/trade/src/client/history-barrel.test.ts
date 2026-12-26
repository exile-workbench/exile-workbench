// @layer unit. S12c Task 3: the history contract names resolve from the contracts barrel the client imports.
import { readFixture } from '@exile-workbench/config/testing';
import {
  parseJsonText,
  parseTrade2History,
  Trade2HistoryAnswerSchema,
} from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';

describe('history barrel', () => {
  it('Trade2HistoryAnswerSchema and parseTrade2History resolve from @exile-workbench/contracts and parse poe2-empty', () => {
    const text = readFixture('packages/contracts/fixtures/trade2/history/poe2-empty.json');
    const json = parseJsonText(text);
    const raw = json.ok ? json.value : null;
    expect(Trade2HistoryAnswerSchema.safeParse(raw).success).toBe(true);
    expect(parseTrade2History(raw)).toEqual({ ok: true, value: { result: [] } });
  });
});
