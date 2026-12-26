// @layer unit. S4 R19, AC23: with the droppable set empty, identity rolls relax to presence only before any
// identity stat drops, one per search in relax order while the anchor page holds a stranger, all in one
// search otherwise.
import { QueryIdSchema } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { drive } from '../testing/drive.ts';
import { inputOf, listingOf, ratesOf, scriptedMarket, searchOf } from '../testing/market.ts';
import type { StatFilter } from '../types.ts';
import { modVectorOf, type HeldRung } from './anchor-take.ts';
import { dropLoop } from './drop-loop.ts';
import { newRunState, type RunState } from './state.ts';

const identityOf = (tradeId: string, statRef: string, min: number): StatFilter => ({
  tradeIds: [tradeId],
  text: `text of ${tradeId}`,
  statRef,
  tag: 'implicit',
  roll: { min, max: null, dp: false, tradeInvert: false, goodness: 0.5 },
  option: null,
  sourceTiers: [null],
  hidden: false,
  disabled: false,
});

const presence = (stat: StatFilter): StatFilter => ({
  ...stat,
  roll: stat.roll === null ? null : { ...stat.roll, min: null, max: null },
});

// Relax order (key ascending): chaos (class 0), fire (class 1), the level line (class 5); input order differs.
const LEVEL = identityOf('implicit.stat_level', '+# to Level of all Spell Skills', 1);
const FIRE = identityOf('implicit.stat_fire', '+#% to Fire Resistance', 25);
const CHAOS = identityOf('implicit.stat_chaos', '+#% to Chaos Resistance', 12);
const STATS = [LEVEL, FIRE, CHAOS] as const;
const INPUT = inputOf(STATS);

const CTX = { nowMs: 0, rates: ratesOf({}), ownAccounts: [] } as const;
const Q0 = QueryIdSchema.parse('q0');
const HELD = {
  after: 'dial',
  request: searchOf(INPUT, STATS),
  queryId: Q0,
  ids: [],
  total: 3,
  stepIndex: 0,
} as const satisfies HeldRung;
const listings = Array.from({ length: 3 }, (_, n) =>
  listingOf({ id: `l${String(n)}`, amount: 5, currency: 'chaos', account: 'Stranger#1' }),
);

/** The identity path with `spent` searches bought and an anchor of 3 whose page holds `page`. */
const stateOf = (spent: number, page: readonly (typeof listings)[number][]): RunState => {
  const state = newRunState(INPUT, { tierTable: null });
  state.spend.searches = spent;
  state.anchor = {
    text: HELD.request.text,
    body: HELD.request.body,
    queryId: Q0,
    modVector: modVectorOf(STATS),
    droppedCount: 0,
    loweredMins: false,
    total: 3,
    rung: 0,
    failed: false,
  };
  state.pages.set(Q0, [...page]);
  return state;
};

describe('identity relax', () => {
  it('3 identity stats, a total of 3 and a stranger on the anchor page relax exactly the first roll in relax order, and with no stranger one rung relaxes all 3', () => {
    const stranger = stateOf(7, listings);
    const one = drive(
      dropLoop(stranger, INPUT, { ...CTX, held: HELD }),
      scriptedMarket([3, 3, 3], listings),
    );
    expect(one.commands[0]).toStrictEqual(searchOf(INPUT, [LEVEL, FIRE, presence(CHAOS)]));
    expect(stranger.steps.map((step) => [step.kind, step.softened])).toStrictEqual([
      ['identity-roll', [CHAOS.text]],
      ['identity-roll', [FIRE.text]],
      ['identity-roll', [LEVEL.text]],
    ]);
    expect(stranger.rungs[0]).toStrictEqual({
      droppedId: CHAOS.tradeIds[0],
      droppedText: CHAOS.text,
      totalBefore: 3,
      totalAfter: 3,
    });
    expect(stranger.relaxedIdentity).toStrictEqual([CHAOS.text, FIRE.text, LEVEL.text]);

    // An own listing only: no stranger, so every rolled identity stat goes presence-only in one search.
    const none = stateOf(9, [
      listingOf({ id: 'own', amount: 5, currency: 'chaos', account: 'Me#1' }),
    ]);
    const all = drive(
      dropLoop(none, INPUT, { ...CTX, ownAccounts: ['Me#1'], held: HELD }),
      scriptedMarket([3], listings),
    );
    expect(all.commands).toStrictEqual([
      searchOf(
        INPUT,
        STATS.map((stat) => presence(stat)),
      ),
    ]);
    expect(none.steps.map((step) => [step.kind, step.softened, step.factor])).toStrictEqual([
      ['identity-roll', [CHAOS.text, FIRE.text, LEVEL.text], 0],
    ]);
    expect(none.rungs).toStrictEqual([]);
    expect(none.active.map((stat) => none.identityRolls.get(stat))).toStrictEqual([
      { min: 1, max: null },
      { min: 25, max: null },
      { min: 12, max: null },
    ]);
  });
});
