// @layer unit. S4 R20, R23, AC26: a single-stat rung outside floor mode that multiplies the total by 15 or more
// from a total above 0 is swap-refused, its rungs row kept and the rung before back; a floor rung never is.
import { QueryIdSchema } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { drive } from '../testing/drive.ts';
import { inputOf, listingOf, ratesOf, scriptedMarket, searchOf } from '../testing/market.ts';
import type { StatFilter } from '../types.ts';
import type { HeldRung } from './anchor-take.ts';
import { dropLoop } from './drop-loop.ts';
import { newRunState, type RunState } from './state.ts';
import { isPopulationSwap } from './swap-guard.ts';

const statOf = (tradeId: string, statRef: string, min: number | null): StatFilter => ({
  tradeIds: [tradeId],
  text: `text of ${tradeId}`,
  statRef,
  tag: tradeId.startsWith('implicit.') ? 'implicit' : 'explicit',
  roll: { min, max: null, dp: false, tradeInvert: false, goodness: 0.5 },
  option: null,
  sourceTiers: [null],
  hidden: false,
  disabled: false,
});

const CHAOS = statOf('explicit.stat_chaos', '+#% to Chaos Resistance', 20);
const FIRE = statOf('explicit.stat_fire', '+#% to Fire Resistance', 30);
const LIFE = statOf('explicit.stat_life', '+# to maximum Life', 60);
const MANA = statOf('explicit.stat_mana', '+# to maximum Mana', 40);
const FOUR = [CHAOS, FIRE, LIFE, MANA] as const;

const CTX = { nowMs: 0, rates: ratesOf({}), ownAccounts: [] } as const;
const Q0 = QueryIdSchema.parse('q0');
const listings = Array.from({ length: 100 }, (_, n) =>
  listingOf({ id: `l${String(n)}`, amount: 10, currency: 'chaos', account: 'Stranger#1' }),
);

const heldOf = (stats: readonly StatFilter[], total: number): HeldRung => ({
  after: 'relaxation',
  request: searchOf(inputOf(stats), stats),
  queryId: Q0,
  ids: [],
  total,
  stepIndex: 0,
});

const stateOf = (stats: readonly StatFilter[], spent: number): RunState => {
  const state = newRunState(inputOf(stats), { tierTable: null });
  state.spend.searches = spent;
  // S13 R27: the run's one oracle was asked already, so these cases see the drop alone.
  state.countOracle = { guess: '', spent: 0, skipped: 'budget' };
  // The held rung's quorum was read already: no fetch before the drop.
  state.quorumVerdicts.set(Q0, false);
  return state;
};

describe('swap guard', () => {
  it('a single-drop rung moving 10 to 150 is swap-refused with ratio 15, a rungs row 10 to 150 and the previous body back, 10 to 149 stands, and a floor rung moving 2 to 300 goes on with no rungs row', () => {
    const input = inputOf(FOUR);
    const held = heldOf(FOUR, 10);

    const refused = stateOf(FOUR, 1);
    const swap = drive(dropLoop(refused, input, { ...CTX, held }), scriptedMarket([150], listings));
    expect(swap.commands).toStrictEqual([searchOf(input, [FIRE, LIFE, MANA])]);
    expect(swap.result).toStrictEqual({
      kind: 'swap-refused',
      rung: held,
      swap: { droppedText: CHAOS.text, ratio: 15 },
      fetchFailures: 0,
    });
    expect(refused.steps.map((step) => [step.kind, step.total, step.verdict])).toStrictEqual([
      ['drop', 150, 'swap-refused'],
    ]);
    expect(refused.rungs).toStrictEqual([
      { droppedId: CHAOS.tradeIds[0], droppedText: CHAOS.text, totalBefore: 10, totalAfter: 150 },
    ]);
    expect(refused.active).toStrictEqual(FOUR);
    expect(refused.droppedMods).toStrictEqual([]);

    const stands = stateOf(FOUR, 1);
    const kept = drive(dropLoop(stands, input, { ...CTX, held }), scriptedMarket([149], listings));
    expect(kept.result).toMatchObject({ kind: 'held', stop: 'ended', rung: { total: 149 } });
    expect(stands.steps.map((step) => step.verdict)).toStrictEqual([null]);
    expect(stands.rungs).toStrictEqual([
      { droppedId: CHAOS.tradeIds[0], droppedText: CHAOS.text, totalBefore: 10, totalAfter: 149 },
    ]);
    expect(stands.active).toStrictEqual([FIRE, LIFE, MANA]);

    // Presence-only identity stats, no stranger, total 2: floor mode, one floor rung (no room for a sweep).
    const identity = [
      statOf('implicit.stat_a', '+#% to Chaos Resistance', null),
      statOf('implicit.stat_b', '+#% to Fire Resistance', null),
      statOf('implicit.stat_c', '+# to maximum Life', null),
      statOf('implicit.stat_d', '+# to maximum Mana', null),
    ];
    const floorInput = inputOf(identity);
    const floor = stateOf(identity, 9);
    const goesOn = drive(
      dropLoop(floor, floorInput, { ...CTX, held: heldOf(identity, 2) }),
      scriptedMarket([300], listings),
    );
    expect(goesOn.commands[0]).toStrictEqual(searchOf(floorInput, identity.slice(1)));
    expect(goesOn.result).toMatchObject({ kind: 'held', stop: 'ended', rung: { total: 300 } });
    expect(floor.steps.map((step) => [step.kind, step.verdict])).toStrictEqual([
      ['floor-subset', null],
    ]);
    expect(floor.rungs).toStrictEqual([]);
    expect(floor.active).toStrictEqual(identity.slice(1));
  });

  it('a measured rung of a stat whose sources name Rotund at tier 3 carries droppedKey nt:Rotund#T3, and a stat with no named tiered source carries no droppedKey member', () => {
    const named: StatFilter = { ...CHAOS, sourceTiers: [3], sourceNames: ['Rotund'] };
    const stats = [named, FIRE, LIFE, MANA];
    const state = stateOf(stats, 1);
    drive(
      dropLoop(state, inputOf(stats), { ...CTX, held: heldOf(stats, 10) }),
      scriptedMarket([20], listings),
    );
    expect(state.rungs[0]).toStrictEqual({
      droppedId: CHAOS.tradeIds[0],
      droppedText: CHAOS.text,
      totalBefore: 10,
      totalAfter: 20,
      droppedKey: 'nt:Rotund#T3',
    });

    const plain = stateOf(FOUR, 1);
    drive(
      dropLoop(plain, inputOf(FOUR), { ...CTX, held: heldOf(FOUR, 10) }),
      scriptedMarket([20], listings),
    );
    expect(plain.rungs[0]).toStrictEqual({
      droppedId: CHAOS.tradeIds[0],
      droppedText: CHAOS.text,
      totalBefore: 10,
      totalAfter: 20,
    });
    expect(plain.rungs[0] !== undefined && 'droppedKey' in plain.rungs[0]).toBe(false);
  });

  it('isPopulationSwap is true at a ratio of 15 or more from a total above 0', () => {
    expect([
      isPopulationSwap(10, 150),
      isPopulationSwap(10, 149),
      isPopulationSwap(0, 300),
      isPopulationSwap(1, 15),
    ]).toStrictEqual([true, false, false, true]);
  });
});
