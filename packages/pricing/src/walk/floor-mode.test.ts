// @layer unit. S4 R20: floor mode starts with nothing droppable, no identity roll left to relax, a total
// under MIN_COMPARABLES and no stranger on the anchor page. A floor rung records its label, no rungs row.
import { QueryIdSchema, type Trade2SearchBody } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { listingOf } from '../testing/market.ts';
import type { StatFilter } from '../types.ts';
import {
  anchorHasStranger,
  floorLabelOf,
  presenceMovesABound,
  recordFloorRung,
  shouldEnterFloor,
} from './floor-mode.ts';
import { newRunState, type RunState } from './state.ts';

const statOf = (
  tradeId: string,
  statRef: string,
  roll: { readonly min: number | null; readonly max: number | null },
): StatFilter => ({
  tradeIds: [tradeId],
  text: `text of ${tradeId}`,
  statRef,
  tag: 'explicit',
  roll: { ...roll, dp: false, tradeInvert: false, goodness: 0.5 },
  option: null,
  sourceTiers: [null],
  hidden: false,
  disabled: false,
});

const PRESENCE = { min: null, max: null } as const;
const CHAOS = statOf('implicit.stat_chaos', '+#% to Chaos Resistance', PRESENCE);
const ENCHANT = statOf('enchant.stat_level', '+# to Level of all Spell Skills', PRESENCE);
const PLAIN = statOf('explicit.stat_life', '+# to maximum Life', { min: 40, max: null });

const stateOf = (stats: readonly StatFilter[]): RunState =>
  newRunState({ stats, item: { baseType: null }, excludeListingIds: [] }, { tierTable: null });

const BODY: Trade2SearchBody = {
  query: { status: { option: 'securable' } },
  sort: { price: 'asc' },
} as const;
const Q = QueryIdSchema.parse('q1');

/** Takes a thin anchor whose held page holds the given sellers. */
const withAnchorPage = (state: RunState, accounts: readonly string[]): void => {
  state.anchor = {
    text: JSON.stringify(BODY),
    body: BODY,
    queryId: Q,
    modVector: [],
    droppedCount: 0,
    loweredMins: false,
    total: accounts.length,
    rung: 0,
    failed: false,
  };
  state.pages.set(
    Q,
    accounts.map((account, n) =>
      listingOf({ id: `a${String(n)}`, amount: 5, currency: 'chaos', account }),
    ),
  );
};

const ME = 'Me#0001';

describe('shouldEnterFloor', () => {
  it('enters with nothing droppable, no roll left to relax, a total under 5 and no stranger on the anchor page', () => {
    const state = stateOf([CHAOS, ENCHANT]);
    expect(shouldEnterFloor(state, { total: 4, ownAccounts: [ME] })).toBe(true);
    withAnchorPage(state, [ME]);
    expect(shouldEnterFloor(state, { total: 0, ownAccounts: [ME] })).toBe(true);
  });

  it('stays out at a total of 5, with a stranger on the anchor page, a droppable stat or an identity roll left to relax', () => {
    expect(shouldEnterFloor(stateOf([CHAOS, ENCHANT]), { total: 5, ownAccounts: [ME] })).toBe(
      false,
    );

    const stranger = stateOf([CHAOS, ENCHANT]);
    withAnchorPage(stranger, [ME, 'Other#0002']);
    expect(shouldEnterFloor(stranger, { total: 2, ownAccounts: [ME] })).toBe(false);

    expect(shouldEnterFloor(stateOf([CHAOS, PLAIN]), { total: 2, ownAccounts: [ME] })).toBe(false);

    const rolled = statOf('implicit.stat_fire', '+#% to Fire Resistance', { min: 20, max: null });
    expect(shouldEnterFloor(stateOf([CHAOS, rolled]), { total: 2, ownAccounts: [ME] })).toBe(false);
  });
});

describe('anchorHasStranger', () => {
  it('is false with no anchor, a failed anchor, no held page or only own listings', () => {
    const state = stateOf([CHAOS]);
    expect(anchorHasStranger(state, [ME])).toBe(false);
    withAnchorPage(state, [ME]);
    expect(anchorHasStranger(state, [ME])).toBe(false);
    withAnchorPage(state, ['Other#0002']);
    expect(anchorHasStranger(state, [ME])).toBe(true);
    expect(anchorHasStranger(state, [])).toBe(true);
    if (state.anchor !== null) {
      state.anchor.failed = true;
    }
    expect(anchorHasStranger(state, [ME])).toBe(false);
  });
});

describe('presenceMovesABound', () => {
  it('moves on a min that is not 0 (NaN included) or any max, never on min 0 or -0 with no max', () => {
    const roll = (min: number | null, max: number | null): StatFilter['roll'] =>
      statOf('x', 'x', { min, max }).roll;
    expect(presenceMovesABound(roll(12, null))).toBe(true);
    expect(presenceMovesABound(roll(Number.NaN, null))).toBe(true);
    expect(presenceMovesABound(roll(0, 3))).toBe(true);
    expect(presenceMovesABound(roll(null, 3))).toBe(true);
    expect(presenceMovesABound(roll(0, null))).toBe(false);
    expect(presenceMovesABound(roll(-0, null))).toBe(false);
    expect(presenceMovesABound(roll(null, null))).toBe(false);
    expect(presenceMovesABound(null)).toBe(false);
  });
});

describe('floor rung', () => {
  it('labels an enchant.<id> stat <text> (enchant), records the labels in droppedIdentity and adds no rungs row', () => {
    expect(floorLabelOf(CHAOS)).toBe('text of implicit.stat_chaos');
    expect(floorLabelOf(ENCHANT)).toBe('text of enchant.stat_level (enchant)');

    const state = stateOf([CHAOS, ENCHANT]);
    recordFloorRung(state, [ENCHANT]);
    expect(state.droppedIdentity).toEqual(['text of enchant.stat_level (enchant)']);
    expect(state.rungs).toEqual([]);
  });
});
