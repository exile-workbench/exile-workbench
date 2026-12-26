// @layer unit. S13 R11, R12, AC12: a stored run row as the learner reads it.
import { describe, expect, it } from 'vitest';
import { PRICE_RUN_VERSION } from '@exile-workbench/contracts';
import type { UnconsumedRun } from '@exile-workbench/store';
import { parseRun } from './parse-run.ts';

const RUNGS = JSON.stringify([
  { droppedId: 'explicit.stat_1', droppedText: 'life', totalBefore: 1, totalAfter: 3 },
  {
    droppedId: 'explicit.stat_2',
    droppedText: 'res',
    totalBefore: 3,
    totalAfter: 9,
    droppedKey: 'nt:Foo#T2',
  },
]);

const row = (over: Partial<UnconsumedRun> = {}): UnconsumedRun => ({
  id: 7,
  ts: 1000,
  league: 'L',
  category: 'Ring',
  origin: 'panel',
  answerV: PRICE_RUN_VERSION,
  rungs: RUNGS,
  ...over,
});

const kindOf = (parsed: ReturnType<typeof parseRun>): string =>
  parsed.kind === 'learn' ? 'learn' : parsed.entry.kind;

describe('parse run', () => {
  it('M2 review A-W2: a market-watch background run consumes skipped like origin background, a panel run learns', () => {
    expect(parseRun(row({ origin: 'market-watch' }))).toEqual({
      kind: 'consume',
      entry: { checkId: 7, kind: 'skipped', detail: 'background' },
    });
    expect(kindOf(parseRun(row({ origin: 'panel' })))).toBe('learn');
  });

  it("origin background consumes skipped, answer_v 2 or null, rungs null, rungs not JSON and a rung missing totalAfter consume unreadable, a null category learns under '' and a null league is unreadable", () => {
    expect(parseRun(row({ origin: 'background' }))).toEqual({
      kind: 'consume',
      entry: { checkId: 7, kind: 'skipped', detail: 'background' },
    });
    const missingTotal = JSON.stringify([{ droppedId: 'x', droppedText: 'x', totalBefore: 1 }]);
    expect(
      [
        row({ answerV: 2 }),
        row({ answerV: null }),
        row({ rungs: null }),
        row({ rungs: 'not json' }),
        row({ rungs: missingTotal }),
        row({ league: null }),
      ].map((r) => kindOf(parseRun(r))),
    ).toEqual(['unreadable', 'unreadable', 'unreadable', 'unreadable', 'unreadable', 'unreadable']);
    expect(parseRun(row({ category: null }))).toEqual({
      kind: 'learn',
      run: {
        checkId: 7,
        ts: 1000,
        league: 'L',
        category: '',
        rungs: [
          { droppedId: 'explicit.stat_1', droppedText: 'life', totalBefore: 1, totalAfter: 3 },
          {
            droppedId: 'explicit.stat_2',
            droppedText: 'res',
            totalBefore: 3,
            totalAfter: 9,
            droppedKey: 'nt:Foo#T2',
          },
        ],
      },
    });
  });
});
