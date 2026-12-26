// @layer unit. A thin rung 0 on the empty path lowers its rolls before it gives a stat away, each step
// under the memo rule.
import { describe, expect, it } from 'vitest';
import { drive } from '../testing/drive.ts';
import { inputOf, scriptedMarket, searchOf } from '../testing/market.ts';
import type { StatFilter } from '../types.ts';
import { newRunState, type RunState } from './state.ts';
import { thinSchedule } from './thin-schedule.ts';

const statOf = (tradeId: string, min: number): StatFilter => ({
  tradeIds: [tradeId],
  text: tradeId,
  statRef: '+# to maximum Life',
  tag: tradeId.split('.')[0] ?? '',
  roll: { min, max: null, dp: false, tradeInvert: false, goodness: 0.5 },
  option: null,
  sourceTiers: [1],
  hidden: false,
  disabled: false,
});

const at = (stat: StatFilter, min: number): StatFilter =>
  stat.roll === null ? stat : { ...stat, roll: { ...stat.roll, min } };

const stateOf = (stats: readonly StatFilter[]): RunState =>
  newRunState(inputOf(stats), { tierTable: null });

const LIFE = statOf('explicit.stat_1', 50);
const ARMOUR = statOf('explicit.stat_2', 20);
const STATS = [LIFE, ARMOUR] as const;

describe('thin schedule', () => {
  it('rung 0 at 3 on the empty path softens 0.85 and, while the total stays under 5, 0.5', () => {
    const input = inputOf(STATS);
    const state = stateOf(STATS);
    const { commands, result } = drive(
      thinSchedule(state, input, { total: 3 }),
      scriptedMarket([4, 6], []),
    );

    expect(commands).toEqual([
      searchOf(input, [at(LIFE, 42), at(ARMOUR, 17)]),
      searchOf(input, [at(LIFE, 25), at(ARMOUR, 10)]),
    ]);
    expect(state.steps.map((step) => [step.kind, step.factor, step.softened, step.total])).toEqual([
      ['soften', 0.85, ['explicit.stat_1', 'explicit.stat_2'], 4],
      ['soften', 0.5, ['explicit.stat_1', 'explicit.stat_2'], 6],
    ]);
    expect(state.dial).toEqual({ path: 'thin', factor: 0.5, step: 1 });
    expect(state.loweredMins).toBe(true);
    expect(state.emptyStep).toBe(-1);
    expect(result).toEqual({ ok: true, value: 6 });

    const reached = stateOf(STATS);
    const one = drive(thinSchedule(reached, input, { total: 3 }), scriptedMarket([5], []));

    expect(one.commands).toHaveLength(1);
    expect(reached.dial).toEqual({ path: 'thin', factor: 0.85, step: 0 });
    expect(one.result).toEqual({ ok: true, value: 5 });
  });

  it('goes on to 0.5 after a thin rung that answers 0', () => {
    const state = stateOf(STATS);
    const { commands, result } = drive(
      thinSchedule(state, inputOf(STATS), { total: 3 }),
      scriptedMarket([0, 2], []),
    );

    expect(commands).toHaveLength(2);
    expect(result).toEqual({ ok: true, value: 2 });
  });

  it('does not run at a total of 0 or of 5, after a lowered bound, or on the identity path', () => {
    const identity = statOf('implicit.stat_3', 40);
    const lowered = stateOf(STATS);
    lowered.loweredMins = true;
    const cases = [
      { state: stateOf(STATS), stats: STATS, total: 0 },
      { state: stateOf(STATS), stats: STATS, total: 5 },
      { state: lowered, stats: STATS, total: 3 },
      { state: stateOf([identity]), stats: [identity], total: 3 },
    ];

    for (const { state, stats, total } of cases) {
      const { commands, result } = drive(thinSchedule(state, inputOf(stats), { total }), []);
      expect(commands).toEqual([]);
      expect(state.dial).toBeNull();
      expect(result).toEqual({ ok: true, value: total });
    }
  });

  it('a step that moves no bound buys no search and leaves loweredMins and the dial unset', () => {
    const zero = [statOf('explicit.stat_1', 0), statOf('explicit.stat_2', 0)];
    const state = stateOf(zero);
    const { commands, result } = drive(thinSchedule(state, inputOf(zero), { total: 2 }), []);

    expect(commands).toEqual([]);
    expect(state.loweredMins).toBe(false);
    expect(state.dial).toBeNull();
    expect(result).toEqual({ ok: true, value: 2 });
  });
});
