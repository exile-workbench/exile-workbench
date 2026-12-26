// @layer unit. S4 R22: when no subset priced, one fallback search drops the head candidate with every remaining
// identity stat presence-only and fetches FETCH_LIMIT ids. Priced, it is the floor with presenceOnly; unpriced,
// the whole pre-sweep state comes back.
import { ListingIdSchema, QueryIdSchema, type Trade2Listing } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { drive } from '../testing/drive.ts';
import { inputOf, listingOf, ratesOf, searchOf } from '../testing/market.ts';
import type { Answer, Command, StatFilter } from '../types.ts';
import { modVectorOf, type HeldRung } from './anchor-take.ts';
import { floorFallback } from './floor-fallback.ts';
import { floorSweep, type FloorContext } from './floor-sweep.ts';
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

/** Drop order: chaos, fire, enchant (floor-sweep.test.ts pins it). */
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

const stateOf = (): RunState => {
  const state = newRunState(INPUT, { tierTable: null });
  state.floorMode = true;
  state.spend.searches = 5;
  for (const [stat, min] of SOFTENED) {
    state.identityRolls.set(stat, { min, max: null });
  }
  state.relaxedIdentity.push(CHAOS.text, FIRE.text, ENCHANT.text);
  return state;
};

const pool = (prefix: string, count: number): readonly Trade2Listing[] =>
  Array.from({ length: count }, (_, n) =>
    listingOf({ id: `${prefix}${String(n)}`, amount: 7, currency: 'chaos', account: 'Seller#1' }),
  );

/** Each subset at its softened rolls answers 0; the presence-only fallback answers `fallback`. */
const marketOf = (fallback: readonly Trade2Listing[]): ((command: Command) => Answer) => {
  const answers = new Map([
    [searchOf(INPUT, [rolled(ENCHANT), rolled(FIRE)]).text, { id: 'qA', listings: [] }],
    [searchOf(INPUT, [rolled(ENCHANT), rolled(CHAOS)]).text, { id: 'qB', listings: [] }],
    [searchOf(INPUT, [rolled(FIRE), rolled(CHAOS)]).text, { id: 'qC', listings: [] }],
    [searchOf(INPUT, [ENCHANT, FIRE]).text, { id: 'qD', listings: fallback }],
  ]);
  const byId = new Map(fallback.map((listing) => [listing.id, listing]));
  return (command) => {
    if (command.kind === 'fetch') {
      return {
        ok: true,
        value: {
          listings: command.ids.flatMap((id) => byId.get(id) ?? []),
          missing: [],
          unasked: [],
          complete: true,
          error: null,
          warnings: [],
          archived: [],
        },
      };
    }
    const entry = answers.get(command.text);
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

const HELD: HeldRung = {
  after: 'relaxation',
  request: searchOf(INPUT, [ENCHANT, FIRE, CHAOS]),
  queryId: QueryIdSchema.parse('q0'),
  ids: [],
  total: 2,
  stepIndex: 4,
} as const;

/** The sweep (nothing prices) and then the fallback over one market. */
const sweepThenFallback = (state: RunState, fallback: readonly Trade2Listing[]) => {
  const market = marketOf(fallback);
  const ctx: FloorContext = { nowMs: 0, rates: ratesOf({}), ownAccounts: [], held: HELD };
  const sweep = drive(floorSweep(state, INPUT, ctx), market);
  const after = drive(floorFallback(state, INPUT, ctx), market);
  return { sweep, after };
};

describe('floor fallback', () => {
  it('no priced subset runs one presence-only search, a priced one answers the floor with presenceOnly true and an unpriced one restores the pre-sweep body and mod vector byte for byte', () => {
    const priced = stateOf();
    const { sweep, after } = sweepThenFallback(priced, pool('d', 25));

    expect(sweep.result).toEqual({ kind: 'unpriced', rung: HELD, fetchFailures: 0 });
    const fallbackSearch = searchOf(INPUT, [ENCHANT, FIRE]);
    expect(after.commands).toEqual([
      fallbackSearch,
      {
        kind: 'fetch',
        queryId: QueryIdSchema.parse('qD'),
        ids: Array.from({ length: 20 }, (_, n) => ListingIdSchema.parse(`d${String(n)}`)),
      },
    ]);
    expect(after.result).toMatchObject({
      kind: 'floor',
      fetchFailures: 0,
      rung: { queryId: 'qD', total: 25 },
    });
    expect(priced.floorPresenceOnly).toBe(true);
    expect(priced.droppedIdentity).toEqual(['text of implicit.stat_chaos']);
    expect(priced.droppedMods).toEqual(['text of implicit.stat_chaos']);
    expect(priced.relaxedIdentity).toEqual([FIRE.text, ENCHANT.text]);
    expect(priced.active).toEqual([ENCHANT, FIRE]);
    expect(priced.steps.at(-1)).toMatchObject({
      kind: 'floor-subset',
      dropped: ['text of implicit.stat_chaos'],
      softened: [ENCHANT.text, FIRE.text],
      factor: 0,
      verdict: 'floor',
    });
    expect(priced.spend).toEqual({ searches: 9, fetches: 1 });
    expect(priced.rungs).toEqual([]);

    const unpriced = stateOf();
    const bodyBefore = HELD.request.text;
    const vectorBefore = modVectorOf(unpriced.active);
    const activeBefore = [...unpriced.active];
    const thin = sweepThenFallback(unpriced, pool('d', 3));

    expect(thin.after.commands).toHaveLength(2);
    expect(thin.after.result).toEqual({ kind: 'unpriced', rung: HELD, fetchFailures: 0 });
    expect(unpriced.active).toStrictEqual(activeBefore);
    expect(searchOf(INPUT, unpriced.active).text).toBe(bodyBefore);
    expect(modVectorOf(unpriced.active)).toStrictEqual(vectorBefore);
    expect(unpriced.floorPresenceOnly).toBe(false);
    expect(unpriced.droppedIdentity).toEqual([]);
    expect(unpriced.droppedMods).toEqual([]);
    expect(unpriced.relaxedIdentity).toEqual([CHAOS.text, FIRE.text, ENCHANT.text]);
  });
});
