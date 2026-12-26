// @layer unit. S13 R4, R5, R7, R8: the learner of one rung, AC5 and AC7.
import { describe, expect, it } from 'vitest';
import { learnRung, rungKeyOf, type LearnInput, type LearnRung } from './learn.ts';

const rung = (
  totalBefore: number,
  totalAfter: number,
  droppedId = 'explicit.stat_1',
): LearnRung => ({
  droppedId,
  totalBefore,
  totalAfter,
});

const fresh = { history: [], trailing: [], row: null } as const satisfies LearnInput;

describe('learner', () => {
  it("a rung with droppedId '' and no droppedKey answers skip no-key, and with droppedKey nt:Foo#T2 rungKeyOf answers that key over its droppedId", () => {
    expect(learnRung(fresh, rung(1, 3, ''))).toEqual({ kind: 'skip', why: 'no-key' });
    expect(rungKeyOf(rung(1, 3, ''))).toBeNull();
    expect(rungKeyOf({ ...rung(1, 3), droppedKey: 'nt:Foo#T2' })).toBe('nt:Foo#T2');
    expect(rungKeyOf({ ...rung(1, 3), droppedKey: '' })).toBe('explicit.stat_1');
  });

  it('a 0 to 0 rung answers skip zero-zero and a 0 to 4 rung learns ratio 5', () => {
    expect(learnRung(fresh, rung(0, 0))).toEqual({ kind: 'skip', why: 'zero-zero' });
    expect(learnRung(fresh, rung(0, 4))).toEqual({
      kind: 'accept',
      ratio: 5,
      row: { ewma: 5, samples: 1 },
    });
  });

  it('five accepted ratios of 2.0 then 2.1 accept with the row 0.7 e + 0.3 * 2.1 and samples + 1, then 11.0 rejects with the row unchanged', () => {
    const row = { ewma: 2, samples: 5 };
    const history = [2, 2, 2, 2, 2];

    // 2.1 = (20 + 1) / (9 + 1), 11 = (10 + 1) / (0 + 1).
    expect(learnRung({ history, trailing: [], row }, rung(9, 20))).toEqual({
      kind: 'accept',
      ratio: 2.1,
      row: { ewma: 0.7 * 2 + 0.3 * 2.1, samples: 6 },
    });
    expect(learnRung({ history, trailing: [], row }, rung(0, 10))).toEqual({
      kind: 'reject',
      ratio: 11,
      median: 2,
      run: 1,
    });
  });

  it("a reject whose trailing run holds two rejected ratios answers rebase with the run's median and its length 3", () => {
    expect(
      learnRung(
        { history: [2, 2, 2, 2, 2], trailing: [11, 13], row: { ewma: 2, samples: 5 } },
        rung(0, 11),
      ),
    ).toEqual({ kind: 'rebase', ratio: 12, row: { ewma: 12, samples: 3 }, run: 3 });
    expect(
      learnRung(
        { history: [2, 2, 2, 2, 2], trailing: [11], row: { ewma: 2, samples: 5 } },
        rung(0, 11),
      ),
    ).toEqual({ kind: 'reject', ratio: 12, median: 2, run: 2 });
  });
});
