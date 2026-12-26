// @layer unit. S4 R41: tape rows numbered from 1 in send order, rungs kept in order.
import { describe, expect, it } from 'vitest';
import { newRunState } from './state.ts';
import { recordRung, recordStep } from './tape.ts';

const row = (kind: string) => ({
  kind,
  mods: 3,
  total: null,
  dropped: null,
  softened: null,
  factor: null,
  verdict: null,
});

describe('tape', () => {
  it('recordStep numbers rows 1, 2, 3 and answers the stored row', () => {
    const state = newRunState(
      { stats: [], item: { baseType: null }, excludeListingIds: [] },
      { tierTable: null },
    );

    const first = recordStep(state, row('strict'));
    recordStep(state, row('soften'));
    recordStep(state, { ...row('drop'), dropped: ['+# to maximum Life'] });
    first.total = 4;

    expect(state.steps.map((step) => [step.index, step.kind])).toEqual([
      [1, 'strict'],
      [2, 'soften'],
      [3, 'drop'],
    ]);
    expect(state.steps[0]?.total).toBe(4);
    expect(state.steps[2]?.dropped).toEqual(['+# to maximum Life']);
  });

  it('recordRung appends rows in order', () => {
    const state = newRunState(
      { stats: [], item: { baseType: null }, excludeListingIds: [] },
      { tierTable: null },
    );
    const rung = { droppedId: 'explicit.stat_1', droppedText: 'a', totalBefore: 2, totalAfter: 9 };

    recordRung(state, rung);
    recordRung(state, { ...rung, droppedId: 'explicit.stat_2', totalBefore: 9, totalAfter: 30 });

    expect(state.rungs.map((r) => r.droppedId)).toEqual(['explicit.stat_1', 'explicit.stat_2']);
  });
});
