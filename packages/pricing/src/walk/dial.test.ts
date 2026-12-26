// @layer unit. S4 R12, R13, R14: the zero-market dial after rung 0, each step measured from the original min,
// and a rung that moves no bound buys no search.
import { describe, expect, it } from 'vitest';
import { drive } from '../testing/drive.ts';
import { inputOf, scriptedMarket, searchOf } from '../testing/market.ts';
import type { Refused, StatFilter } from '../types.ts';
import { dialPhase } from './dial.ts';
import { newRunState, type RunState } from './state.ts';

type Roll = { readonly min: number | null; readonly dp?: boolean };

const statOf = (tradeId: string, roll: Roll | null): StatFilter => ({
  tradeIds: [tradeId],
  text: tradeId,
  statRef: '+# to maximum Life',
  tag: tradeId.split('.')[0] ?? '',
  roll:
    roll === null
      ? null
      : { min: roll.min, max: null, dp: roll.dp ?? false, tradeInvert: false, goodness: 0.5 },
  option: roll === null ? 1 : null,
  sourceTiers: [1],
  hidden: false,
  disabled: false,
});

/** The stat with its rolled min replaced, as the walk sends it. */
const at = (stat: StatFilter, min: number): StatFilter =>
  stat.roll === null ? stat : { ...stat, roll: { ...stat.roll, min } };

const stateOf = (stats: readonly StatFilter[]): RunState =>
  newRunState(inputOf(stats), { tierTable: null });

const LIFE = statOf('explicit.stat_1', { min: 50 });
const SPEED = statOf('explicit.stat_2', { min: 7.5, dp: true });
const IMPLICIT = statOf('implicit.stat_3', { min: 40 });

describe('dial', () => {
  it('rung 0 at 0 with a droppable stat softens at 0.5 then 0.25 of each original min, and with nothing droppable once at 0.85', () => {
    const input = inputOf([LIFE, SPEED]);
    const state = stateOf([LIFE, SPEED]);
    const { commands, result } = drive(
      dialPhase(state, input, { total: 0 }),
      scriptedMarket([0, 0], []),
    );

    expect(commands).toEqual([
      searchOf(input, [at(LIFE, 25), at(SPEED, 3.75)]),
      searchOf(input, [at(LIFE, 12), at(SPEED, 1.87)]),
    ]);
    expect(state.steps.map((step) => [step.kind, step.factor, step.softened, step.total])).toEqual([
      ['soften', 0.5, ['explicit.stat_1', 'explicit.stat_2'], 0],
      ['soften', 0.25, ['explicit.stat_1', 'explicit.stat_2'], 0],
    ]);
    expect(state.dial).toEqual({ path: 'empty', factor: 0.25, step: 1 });
    expect(state.emptyStep).toBe(1);
    expect(state.loweredMins).toBe(true);
    expect(result).toEqual({ ok: true, value: 0 });

    const identityInput = inputOf([IMPLICIT]);
    const identity = stateOf([IMPLICIT]);
    const one = drive(dialPhase(identity, identityInput, { total: 0 }), scriptedMarket([0], []));

    expect(one.commands).toEqual([searchOf(identityInput, [at(IMPLICIT, 34)])]);
    expect(identity.steps.map((step) => [step.kind, step.factor, step.softened])).toEqual([
      ['soften', 0.85, ['implicit.stat_3']],
    ]);
    expect(identity.dial).toEqual({ path: 'identity', factor: 0.85, step: 0 });
    expect(one.result).toEqual({ ok: true, value: 0 });
  });

  it('stops on the first soften rung that answers a market', () => {
    const state = stateOf([LIFE]);
    const { commands, result } = drive(
      dialPhase(state, inputOf([LIFE]), { total: 0 }),
      scriptedMarket([3], []),
    );

    expect(commands).toHaveLength(1);
    expect(state.emptyStep).toBe(0);
    expect(result).toEqual({ ok: true, value: 3 });
  });

  it('does not run on a rung 0 with a market', () => {
    const state = stateOf([LIFE]);
    const { commands, result } = drive(dialPhase(state, inputOf([LIFE]), { total: 2 }), []);

    expect(commands).toEqual([]);
    expect(state.emptyStep).toBe(-1);
    expect(result).toEqual({ ok: true, value: 2 });
  });

  it('a rung that moves no bound buys no search, sets neither loweredMins nor the dial, and still advances the step index', () => {
    const stats = [statOf('explicit.stat_1', { min: 0 }), statOf('explicit.stat_2', null)];
    const state = stateOf(stats);
    const { commands, result } = drive(dialPhase(state, inputOf(stats), { total: 0 }), []);

    expect(commands).toEqual([]);
    expect(state.steps).toEqual([]);
    expect(state.spend.searches).toBe(0);
    expect(state.loweredMins).toBe(false);
    expect(state.dial).toBeNull();
    expect(state.emptyStep).toBe(1);
    expect(state.active).toEqual(stats);
    expect(result).toEqual({ ok: true, value: 0 });
  });

  it('counts a NaN min as moved, and buys its unchanged body text once', () => {
    const nan = statOf('explicit.stat_1', { min: Number.NaN });
    const state = stateOf([nan]);
    const { commands } = drive(
      dialPhase(state, inputOf([nan]), { total: 0 }),
      scriptedMarket([0], []),
    );

    expect(commands).toHaveLength(1);
    expect(state.steps.map((step) => step.softened)).toEqual([['explicit.stat_1']]);
    expect(state.spend.searches).toBe(1);
    expect(state.loweredMins).toBe(true);
    expect(state.dial).toEqual({ path: 'empty', factor: 0.25, step: 1 });
  });

  it('buys no rung once the budget is spent', () => {
    const state = stateOf([LIFE]);
    state.spend.searches = 5;
    const { commands, result } = drive(dialPhase(state, inputOf([LIFE]), { total: 0 }), []);

    expect(commands).toEqual([]);
    expect(state.emptyStep).toBe(-1);
    expect(state.loweredMins).toBe(false);
    expect(result).toEqual({ ok: true, value: 0 });
  });

  it('answers a refused search as its error', () => {
    const refused: Refused = { kind: 'refused', reason: 'budget', retryAfterMs: 1000, detail: 'x' };
    const state = stateOf([LIFE]);
    const { commands, result } = drive(
      dialPhase(state, inputOf([LIFE]), { total: 0 }),
      scriptedMarket([refused], []),
    );

    expect(commands).toHaveLength(1);
    expect(result).toEqual({ ok: false, error: refused });
  });
});
