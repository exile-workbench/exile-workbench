// @layer unit. S4 R20, R21: the floor sweep searches each candidate's subset at the softened identity rolls,
// fetches 10 ids each, picks the highest measured band_low (first of a tie, never a failed or unpriced
// subset), tops the winner up with one fetch and no search, and keeps one search for the fallback.
import { ListingIdSchema, QueryIdSchema, type Trade2Listing } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { drive } from '../testing/drive.ts';
import { inputOf, listingOf, ratesOf, searchOf } from '../testing/market.ts';
import { dropKey, dropOrder } from '../rank/drop-order.ts';
import type { Answer, Command, StatFilter } from '../types.ts';
import type { HeldRung } from './anchor-take.ts';
import { floorSweep, pickBestFloor, type FloorContext } from './floor-sweep.ts';
import { newRunState, type RunState } from './state.ts';

const presenceOf = (tradeId: string, statRef: string): StatFilter => ({
  tradeIds: [tradeId],
  text: `text of ${tradeId}`,
  statRef,
  tag: 'implicit',
  roll: { min: null, max: null, dp: false, tradeInvert: false, goodness: 0.5 },
  option: null,
  sourceTiers: [null],
  hidden: false,
  disabled: false,
});

/** Identity stats the walk relaxed to presence only; their softened rolls wait in `identityRolls`. */
const CHAOS = presenceOf('implicit.stat_chaos', '+#% to Chaos Resistance');
const FIRE = presenceOf('implicit.stat_fire', '+#% to Fire Resistance');
const ENCHANT = presenceOf('enchant.stat_level', '+# to Level of all Spell Skills');
const SOFTENED = [
  [CHAOS, 12],
  [FIRE, 25],
  [ENCHANT, 1],
] as const;
const rolled = (stat: StatFilter): StatFilter => ({
  ...stat,
  roll: {
    min: SOFTENED.find(([softened]) => softened === stat)?.[1] ?? null,
    max: null,
    dp: false,
    tradeInvert: false,
    goodness: 0.5,
  },
});

const INPUT = inputOf([ENCHANT, FIRE, CHAOS]);
const CTX_BASE = { nowMs: 0, rates: ratesOf({}), ownAccounts: [] } as const;

const pool = (prefix: string, amount: number): readonly Trade2Listing[] =>
  Array.from({ length: 30 }, (_, n) =>
    listingOf({ id: `${prefix}${String(n)}`, amount, currency: 'chaos', account: `S${prefix}#1` }),
  );

/** The rung the walk held before the sweep: every identity stat presence-only. */
const heldOf = (): HeldRung => ({
  after: 'relaxation',
  request: searchOf(INPUT, [ENCHANT, FIRE, CHAOS]),
  queryId: QueryIdSchema.parse('q0'),
  ids: [],
  total: 0,
  stepIndex: 4,
});

/** Floor mode with `spent` searches bought and the three rolls relaxed. */
const stateOf = (spent: number): RunState => {
  const state = newRunState(INPUT, { tierTable: null });
  state.floorMode = true;
  state.spend.searches = spent;
  for (const [stat, min] of SOFTENED) {
    state.identityRolls.set(stat, { min, max: null });
  }
  state.relaxedIdentity.push(CHAOS.text, FIRE.text, ENCHANT.text);
  return state;
};

/** Answers each subset body (left-out stat -> pool), and a fetch from all pools; `failing` query ids fail. */
const marketOf = (
  subsets: ReadonlyMap<
    string,
    { readonly id: string; readonly listings: readonly Trade2Listing[] }
  >,
  failing: readonly string[] = [],
): ((command: Command) => Answer) => {
  const all = new Map(
    [...subsets.values()].flatMap((s) => s.listings).map((listing) => [listing.id, listing]),
  );
  return (command) => {
    if (command.kind === 'fetch') {
      const ok = !failing.includes(command.queryId);
      return {
        ok: true,
        value: {
          listings: ok ? command.ids.flatMap((id) => all.get(id) ?? []) : [],
          missing: [],
          unasked: ok ? [] : command.ids,
          complete: ok,
          error: ok
            ? null
            : { kind: 'transport', cause: 'http', status: 502, detail: 'x', retryAfterMs: null },
          warnings: [],
          archived: [],
        },
      };
    }
    const entry = subsets.get(command.text);
    if (entry === undefined) {
      throw new Error(`unexpected search ${command.text}`);
    }
    return {
      ok: true,
      value: {
        answer: {
          id: QueryIdSchema.parse(entry.id),
          result: entry.listings.map((listing) => listing.id),
          total: entry.listings.length,
        },
        body: command.text,
        archived: null,
        recordId: null,
      },
    };
  };
};

const A = searchOf(INPUT, [rolled(ENCHANT), rolled(FIRE)]);
const B = searchOf(INPUT, [rolled(ENCHANT), rolled(CHAOS)]);
const C = searchOf(INPUT, [rolled(FIRE), rolled(CHAOS)]);
/** Subset A (chaos left out) prices at 10, B (fire) and C (enchant) tie at 20. */
const marketMap = () =>
  new Map([
    [A.text, { id: 'qA', listings: pool('a', 10) }],
    [B.text, { id: 'qB', listings: pool('b', 20) }],
    [C.text, { id: 'qC', listings: pool('c', 20) }],
  ]);
const ids = (prefix: string, from: number, to: number): string[] =>
  Array.from({ length: to - from }, (_, n) => `${prefix}${String(from + n)}`);
const fetchOf = (queryId: string, list: readonly string[]): Command => ({
  kind: 'fetch',
  queryId: QueryIdSchema.parse(queryId),
  ids: list.map((id) => ListingIdSchema.parse(id)),
});

describe('floor sweep', () => {
  it('3 candidates with 5 searches of room search 3 subsets at their softened rolls, fetch 10 ids each, pick the highest measured band_low (first of a tie, never a failed one) and top the winner up with one fetch and no search', () => {
    expect(
      dropOrder([ENCHANT, FIRE, CHAOS], (stat) => ({ key: dropKey(stat, null), source: 'prior' })),
    ).toEqual([CHAOS, FIRE, ENCHANT]);
    const state = stateOf(5);
    const ctx: FloorContext = { ...CTX_BASE, held: heldOf() };

    const { commands, result } = drive(floorSweep(state, INPUT, ctx), marketOf(marketMap()));

    expect(commands).toEqual([
      A,
      fetchOf('qA', ids('a', 0, 10)),
      B,
      fetchOf('qB', ids('b', 0, 10)),
      C,
      fetchOf('qC', ids('c', 0, 10)),
      fetchOf('qB', ids('b', 10, 20)),
    ]);
    expect(state.floorSubsets).toEqual([
      { dropped: 'text of implicit.stat_chaos', total: 30, comparables: 10, low: 10 },
      { dropped: 'text of implicit.stat_fire', total: 30, comparables: 10, low: 20 },
      { dropped: 'text of enchant.stat_level (enchant)', total: 30, comparables: 10, low: 20 },
    ]);
    expect(result).toMatchObject({
      kind: 'floor',
      fetchFailures: 0,
      rung: { queryId: 'qB', total: 30 },
    });
    expect(state.spend).toEqual({ searches: 8, fetches: 4 });
    expect(state.active).toEqual([rolled(ENCHANT), rolled(CHAOS)]);
    expect(state.identityRolls.get(state.active[0] ?? ENCHANT)).toEqual({ min: 1, max: null });
    expect(state.droppedMods).toEqual(['text of implicit.stat_fire']);
    expect(state.droppedIdentity).toEqual(['text of implicit.stat_fire']);
    expect(state.relaxedIdentity).toEqual([]);
    expect(state.steps.map((step) => [step.kind, step.dropped, step.verdict])).toEqual([
      ['floor-subset', ['text of implicit.stat_chaos'], null],
      ['floor-subset', ['text of implicit.stat_fire'], 'floor'],
      ['floor-subset', ['text of enchant.stat_level (enchant)'], null],
    ]);
    expect(state.rungs).toEqual([]);
    expect(state.pages.get(QueryIdSchema.parse('qB'))?.map((l) => l.id)).toEqual(ids('b', 0, 20));
    expect(state.pages.has(QueryIdSchema.parse('qA'))).toBe(false);

    // The best subset's fetch fails: it never wins, the tie's other half does, the failure is counted.
    const failed = stateOf(5);
    const second = drive(floorSweep(failed, INPUT, ctx), marketOf(marketMap(), ['qB']));
    expect(failed.floorSubsets[1]).toEqual({
      dropped: 'text of implicit.stat_fire',
      total: 30,
      comparables: 0,
      low: null,
      failed: true,
    });
    expect(second.result).toMatchObject({
      kind: 'floor',
      fetchFailures: 1,
      rung: { queryId: 'qC' },
    });
    expect(second.commands.at(-1)).toEqual(fetchOf('qC', ids('c', 10, 20)));
    expect(failed.active).toEqual([rolled(FIRE), rolled(CHAOS)]);
  });

  it('keeps one search for the fallback: 3 candidates with 3 searches of room search 2 subsets', () => {
    const state = stateOf(7);
    const { commands, result } = drive(
      floorSweep(state, INPUT, { ...CTX_BASE, held: heldOf() }),
      marketOf(marketMap()),
    );

    expect(commands.filter((command) => command.kind === 'search')).toEqual([A, B]);
    expect(state.floorSubsets.map((subset) => subset.dropped)).toEqual([
      'text of implicit.stat_chaos',
      'text of implicit.stat_fire',
    ]);
    expect(state.spend.searches).toBe(9);
    expect(result).toMatchObject({ kind: 'floor', rung: { queryId: 'qB' } });
  });

  it('is not entered outside floor mode, with room for 1 search, with 1 candidate or once it ran', () => {
    const ctx = { ...CTX_BASE, held: heldOf() };
    const outside = stateOf(0);
    outside.floorMode = false;
    const room1 = stateOf(9);
    const single = stateOf(0);
    single.active = [CHAOS];
    const ran = stateOf(0);
    ran.floorSubsets.push({ dropped: 'x', total: 0, comparables: 0, low: null });
    for (const state of [outside, room1, single, ran]) {
      expect(drive(floorSweep(state, INPUT, ctx), []).result).toEqual({ kind: 'not-entered' });
    }
  });

  it('answers unpriced with the pre-sweep active set and rung when no subset prices', () => {
    const state = stateOf(0);
    const held = heldOf();
    const thin = new Map([
      [A.text, { id: 'qA', listings: pool('a', 10).slice(0, 4) }],
      [B.text, { id: 'qB', listings: [] }],
      [C.text, { id: 'qC', listings: pool('c', 20).slice(0, 2) }],
    ]);

    const { result } = drive(floorSweep(state, INPUT, { ...CTX_BASE, held }), marketOf(thin));

    expect(result).toEqual({ kind: 'unpriced', rung: held, fetchFailures: 0 });
    expect(state.active).toEqual([ENCHANT, FIRE, CHAOS]);
    expect(state.floorSubsets.map((subset) => subset.low)).toEqual([null, null, null]);
    expect(state.droppedIdentity).toEqual([]);
  });
});

describe('pickBestFloor', () => {
  it('answers the highest low, the first of a tie, never a failed or unpriced subset, null when none priced', () => {
    expect(pickBestFloor([])).toBeNull();
    expect(pickBestFloor([{ low: null }, { low: 3, failed: true }])).toBeNull();
    expect(pickBestFloor([{ low: 2 }, { low: 5 }, { low: 5 }, { low: 4 }])).toBe(1);
    expect(pickBestFloor([{ low: 2 }, { low: 9, failed: true }, { low: null }])).toBe(0);
    expect(pickBestFloor([{ low: 0 }])).toBe(0);
  });
});
