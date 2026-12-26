// @layer unit. S4 R18, R20: the drop loop drops 2 stats per search on a total of 0 and 1 otherwise, all
// droppable stats down to 2 active after an unchanged drop with no stranger on the anchor page, and keeps
// floor mode once it is on.
import { QueryIdSchema, type Trade2Listing } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import type { PseudoTables } from '../oracle/pseudo-tables.ts';
import { drive } from '../testing/drive.ts';
import { inputOf, listingOf, ratesOf, scriptedMarket, searchOf } from '../testing/market.ts';
import type { StatFilter } from '../types.ts';
import { modVectorOf, type HeldRung } from './anchor-take.ts';
import { dropLoop } from './drop-loop.ts';
import { newRunState, type RunState } from './state.ts';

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

// Drop order: chaos (class 0), fire and cold (class 1, input order), strength (3), then class 5 in input order.
const CHAOS = statOf('explicit.stat_chaos', '+#% to Chaos Resistance', 20);
const FIRE = statOf('explicit.stat_fire', '+#% to Fire Resistance', 30);
const COLD = statOf('explicit.stat_cold', '+#% to Cold Resistance', 30);
const STR = statOf('explicit.stat_str', '+# to Strength', 25);
const LIFE = statOf('explicit.stat_life', '+# to maximum Life', 60);
const RARITY = statOf('explicit.stat_rarity', '#% increased Rarity of Items found', 15);
const MANA = statOf('explicit.stat_mana', '+# to maximum Mana', 40);
const ARMOUR = statOf('explicit.stat_armour', '+# to Armour', 100);
const EIGHT = [LIFE, CHAOS, RARITY, FIRE, MANA, COLD, ARMOUR, STR] as const;

const CTX = { nowMs: 0, rates: ratesOf({}), ownAccounts: [] } as const;
const Q0 = QueryIdSchema.parse('q0');

const heldOf = (stats: readonly StatFilter[], total: number): HeldRung => ({
  after: 'dial',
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
  state.quorumVerdicts.set(Q0, false);
  return state;
};

/** A state whose oracle is still to ask (S13 R27). */
const freshOf = (
  stats: readonly StatFilter[],
  spent: number,
  pseudoTables?: PseudoTables,
): RunState => {
  const state = newRunState(inputOf(stats), {
    tierTable: null,
    ...(pseudoTables === undefined ? {} : { pseudoTables }),
  });
  state.spend.searches = spent;
  state.quorumVerdicts.set(Q0, false);
  return state;
};

/** A listing that carries every stat of `has` at a roll over its min: the oracle's vote reads the rest missing. */
const listingWith = (id: string, has: readonly StatFilter[]): Trade2Listing => ({
  ...listingOf({ id, amount: 10, currency: 'chaos', account: 'Stranger#1' }),
  item: {
    extended: {
      hashes: { explicit: has.map((stat, at) => [stat.tradeIds[0] ?? '', [at]]) },
    },
    explicitMods: has.map((stat) => ({
      hash: `stat.${stat.tradeIds[0] ?? ''}`,
      description: `+${String((stat.roll?.min ?? 0) + 5)} line`,
    })),
  },
});

const oracleRows = (state: RunState) => state.steps.filter((step) => step.kind === 'oracle');

const listings = Array.from({ length: 20 }, (_, n) =>
  listingOf({ id: `l${String(n)}`, amount: 10 + n, currency: 'chaos', account: 'Stranger#1' }),
);

describe('drop loop', () => {
  it('drops a pair on a total of 0, then every droppable stat down to 2 active after the unchanged drop', () => {
    const input = inputOf(EIGHT);
    const state = stateOf(EIGHT, 3);
    const { commands, result } = drive(
      dropLoop(state, input, { ...CTX, held: heldOf(EIGHT, 0) }),
      scriptedMarket([0, 7], listings),
    );
    expect(commands).toStrictEqual([
      searchOf(input, [LIFE, RARITY, MANA, COLD, ARMOUR, STR]),
      searchOf(input, [MANA, ARMOUR]),
    ]);
    expect(state.steps.map((step) => [step.kind, step.dropped, step.total])).toStrictEqual([
      ['drop', [CHAOS.text, FIRE.text], 0],
      ['drop', [COLD.text, STR.text, LIFE.text, RARITY.text], 7],
    ]);
    expect(state.rungs).toStrictEqual([]);
    expect(state.droppedMods).toHaveLength(6);
    expect(result.kind).toBe('held');
  });

  it('drops one stat per search on a total above 0 and adds a rungs row for each', () => {
    const four = [CHAOS, FIRE, LIFE, MANA];
    const input = inputOf(four);
    const state = stateOf(four, 1);
    const { commands, result } = drive(
      dropLoop(state, input, { ...CTX, held: heldOf(four, 3) }),
      scriptedMarket([4, 6], listings),
    );
    expect(commands.filter((command) => command.kind === 'search')).toStrictEqual([
      searchOf(input, [FIRE, LIFE, MANA]),
      searchOf(input, [LIFE, MANA]),
    ]);
    expect(state.rungs).toStrictEqual([
      { droppedId: CHAOS.tradeIds[0], droppedText: CHAOS.text, totalBefore: 3, totalAfter: 4 },
      { droppedId: FIRE.tradeIds[0], droppedText: FIRE.text, totalBefore: 4, totalAfter: 6 },
    ]);
    expect(result).toMatchObject({ kind: 'held', stop: 'ended' });
  });

  it('enters floor mode through shouldEnterFloor and keeps it on with a stranger on the anchor page', () => {
    const identity = [
      statOf('implicit.stat_a', '+#% to Chaos Resistance', null),
      statOf('implicit.stat_b', '+#% to Fire Resistance', null),
      statOf('implicit.stat_c', '+# to maximum Life', null),
    ];
    const input = inputOf(identity);
    const entered = stateOf(identity, 9);
    drive(
      dropLoop(entered, input, { ...CTX, held: heldOf(identity, 0) }),
      scriptedMarket([0], listings),
    );
    expect(entered.floorMode).toBe(true);
    expect(entered.steps.map((step) => [step.kind, step.dropped])).toStrictEqual([
      ['floor-subset', [identity[0]?.text]],
    ]);
    expect(entered.droppedIdentity).toStrictEqual([identity[0]?.text]);

    // Floor mode on and a stranger on the anchor page: shouldEnterFloor says no, the floor stays.
    const kept = stateOf(identity, 9);
    kept.floorMode = true;
    kept.anchor = {
      text: heldOf(identity, 0).request.text,
      body: heldOf(identity, 0).request.body,
      queryId: Q0,
      modVector: modVectorOf(identity),
      droppedCount: 0,
      loweredMins: false,
      total: 2,
      rung: 0,
      failed: false,
    };
    kept.pages.set(Q0, listings.slice(0, 2));
    drive(
      dropLoop(kept, input, { ...CTX, held: heldOf(identity, 2) }),
      scriptedMarket([2], listings),
    );
    expect(kept.steps.map((step) => step.kind)).toStrictEqual(['floor-subset']);
    expect(kept.droppedIdentity).toStrictEqual([identity[0]?.text]);
    expect(kept.rungs).toStrictEqual([]);
  });

  it('the oracle is asked once per run at the first single-drop decision, never in floor mode, never while identity rolls relax, never for a pair drop and never again once an observation is held', () => {
    const four = [CHAOS, FIRE, LIFE, MANA];
    const once = freshOf(four, 1);
    drive(
      dropLoop(once, inputOf(four), { ...CTX, held: heldOf(four, 3) }),
      scriptedMarket([50, 4, 6], listings),
    );
    expect(once.steps.map((step) => step.kind)).toStrictEqual(['oracle', 'drop', 'drop']);
    expect(once.countOracle).toMatchObject({ guess: CHAOS.tradeIds[0], spent: 1 });

    // A total of 0 drops a pair, then the unchanged drop takes every droppable stat at once: no single drop.
    const pairs = freshOf(EIGHT, 3);
    drive(
      dropLoop(pairs, inputOf(EIGHT), { ...CTX, held: heldOf(EIGHT, 0) }),
      scriptedMarket([0, 7], listings),
    );
    expect([oracleRows(pairs), pairs.countOracle]).toStrictEqual([[], null]);

    const identity = [
      statOf('implicit.stat_a', '+#% to Chaos Resistance', null),
      statOf('implicit.stat_b', '+#% to Fire Resistance', null),
      statOf('implicit.stat_c', '+# to maximum Life', null),
    ];
    const floor = freshOf(identity, 9);
    drive(
      dropLoop(floor, inputOf(identity), { ...CTX, held: heldOf(identity, 0) }),
      scriptedMarket([0], listings),
    );
    expect([floor.floorMode, oracleRows(floor), floor.countOracle]).toStrictEqual([true, [], null]);

    const rolled = [
      statOf('implicit.stat_a', '+#% to Chaos Resistance', 20),
      statOf('implicit.stat_b', '+#% to Fire Resistance', 30),
      statOf('implicit.stat_c', '+# to maximum Life', 60),
    ];
    const relaxing = freshOf(rolled, 1);
    drive(
      dropLoop(relaxing, inputOf(rolled), { ...CTX, held: heldOf(rolled, 0) }),
      scriptedMarket([0], listings),
    );
    expect(relaxing.steps[0]?.kind).toBe('identity-roll');
    expect([oracleRows(relaxing), relaxing.countOracle]).toStrictEqual([[], null]);

    const held = freshOf(four, 1);
    held.countOracle = { guess: CHAOS.tradeIds[0] ?? '', spent: 0, skipped: 'fill<2' };
    drive(
      dropLoop(held, inputOf(four), { ...CTX, held: heldOf(four, 3) }),
      scriptedMarket([4, 6], listings),
    );
    expect(oracleRows(held)).toStrictEqual([]);
  });

  it("a named droppable stat drops instead of the head with byOracle true on its drop row and its text as the oracle row's named, through the swap guard and the rung record, and a named identity stat leaves the head to drop", () => {
    const four = [CHAOS, FIRE, LIFE, MANA];
    const input = inputOf(four);
    const state = freshOf(four, 1);
    // Every oracle listing carries all but Fire: the exact vote names Fire, not the head (Chaos).
    const page = Array.from({ length: 10 }, (_, n) =>
      listingWith(`v${String(n)}`, [CHAOS, LIFE, MANA]),
    );
    const { commands } = drive(
      dropLoop(state, input, { ...CTX, held: heldOf(four, 3) }),
      scriptedMarket([50, 4, 6], [...page, ...listings]),
    );
    expect(state.countOracle).toMatchObject({
      guess: CHAOS.tradeIds[0],
      named: FIRE.tradeIds[0],
      agreed: false,
    });
    expect(oracleRows(state)[0]?.oracle).toStrictEqual({ fill: 4, named: FIRE.text });
    const drops = state.steps.filter((step) => step.kind === 'drop');
    expect(drops.map((step) => [step.dropped, step.byOracle])).toStrictEqual([
      [[FIRE.text], true],
      [[CHAOS.text], undefined],
    ]);
    expect(commands.filter((command) => command.kind === 'search').slice(1, 2)).toStrictEqual([
      searchOf(input, [CHAOS, LIFE, MANA]),
    ]);
    expect(state.rungs[0]).toStrictEqual({
      droppedId: FIRE.tradeIds[0],
      droppedText: FIRE.text,
      totalBefore: 3,
      totalAfter: 4,
    });
    // The vote names only fill ids, which are droppable by construction (R29): an identity stat is never named,
    // so the head-keeping branch for a name outside the droppable set has no reachable case through the vote.
  });

  it("a pseudo head the run's pseudo tables fold joins the fill and the oracle votes on it, and the same run with no pseudoTables skips guess-not-foldable", () => {
    const total = statOf(
      'pseudo.pseudo_total_chaos_resistance',
      '+#% total to Chaos Resistance',
      20,
    );
    const stats = [total, FIRE, LIFE, MANA];
    const tables: PseudoTables = {
      rules: [
        {
          pseudo: total.statRef,
          group: null,
          stats: [{ ref: '+#% to Chaos Resistance', multiplier: 1, required: false }],
        },
      ],
      statByRef: (ref) =>
        ref === '+#% to Chaos Resistance'
          ? [
              {
                ref,
                tradeIds: ['explicit.stat_chaos'],
                matchers: [{ text: '+#% to Chaos Resistance', negate: false }],
                inverted: false,
              },
            ]
          : [],
      elements: new Map(),
    };
    const folded = freshOf(stats, 1, tables);
    drive(
      dropLoop(folded, inputOf(stats), { ...CTX, held: heldOf(stats, 3) }),
      scriptedMarket([50, 4, 6], listings),
    );
    expect(oracleRows(folded)[0]?.oracle?.fill).toBe(4);
    expect(folded.countOracle).toMatchObject({ guess: total.tradeIds[0], spent: 1 });

    const bare = freshOf(stats, 1);
    drive(
      dropLoop(bare, inputOf(stats), { ...CTX, held: heldOf(stats, 3) }),
      scriptedMarket([4, 6], listings),
    );
    expect(oracleRows(bare)).toStrictEqual([]);
    expect(bare.countOracle).toStrictEqual({
      guess: total.tradeIds[0],
      spent: 0,
      skipped: 'guess-not-foldable',
    });
  });
});
