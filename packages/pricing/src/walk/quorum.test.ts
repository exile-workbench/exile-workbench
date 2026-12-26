// @layer unit. S4 R17, AC21: a rung of MIN_COMPARABLES..TARGET_COMPARABLES-1 is fetched once and stops
// the walk when STOP_COMPARABLES stranger asks survive the MAD filter.
import { QueryIdSchema, type Trade2SearchBody } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import type { SummaryContext } from '../band/summarise.ts';
import { drive } from '../testing/drive.ts';
import { listingOf, ratesOf, scriptedMarket } from '../testing/market.ts';
import type { Answer, Command, StatFilter } from '../types.ts';
import type { HeldRung } from './anchor-take.ts';
import { searchStep, type SearchRequest } from './commands.ts';
import { quorumCheck } from './quorum.ts';
import { newRunState, type RunState } from './state.ts';

const OWNER = 'Seller1#0001';
const ctxOf = (): SummaryContext => ({ nowMs: 0, rates: ratesOf({}), ownAccounts: [OWNER] });

const statOf = (): StatFilter => ({
  tradeIds: ['explicit.stat_1'],
  text: '+# to maximum Life',
  statRef: '+# to maximum Life',
  tag: 'explicit',
  roll: { min: 50, max: null, dp: false, tradeInvert: false, goodness: 0.5 },
  option: null,
  sourceTiers: [1],
  hidden: false,
  disabled: false,
});

const requestOf = (): SearchRequest => {
  const body: Trade2SearchBody = {
    query: { status: { option: 'securable' } },
    sort: { price: 'asc' },
  };
  return { body, text: JSON.stringify(body) };
};

/** `strangers` asks at 10, 11, ... chaos, one stranger outlier at 1000 and own asks up to 12 listings. */
const pageOf = (strangers: number) => {
  const near = Array.from({ length: strangers }, (_, n) =>
    listingOf({
      id: `s${String(n)}`,
      amount: 10 + n,
      currency: 'chaos',
      account: `Seller${String(n + 2)}#0002`,
    }),
  );
  const outlier = listingOf({
    id: 'far',
    amount: 1000,
    currency: 'chaos',
    account: 'Seller99#0003',
  });
  const own = Array.from({ length: 11 - strangers }, (_, n) =>
    listingOf({ id: `o${String(n)}`, amount: 10, currency: 'chaos', account: OWNER }),
  );
  return [...near, outlier, ...own];
};

/** Buys one rung of `total` through the real search helper and answers its held shape. */
const boughtRung = (
  total: number,
  strangers: number,
): {
  readonly state: RunState;
  readonly rung: HeldRung;
  readonly market: (c: Command) => Answer;
} => {
  const state = newRunState(
    { stats: [statOf()], item: { baseType: null }, excludeListingIds: [] },
    { tierTable: null },
  );
  const market = scriptedMarket([total], pageOf(strangers));
  const request = requestOf();
  const { result } = drive(
    searchStep(state, request, { kind: 'drop', dropped: null, softened: null, factor: null }),
    market,
  );
  if (result === 'over-budget' || !result.ok || !('answer' in result.value)) {
    throw new Error('boughtRung: the search did not answer');
  }
  const answer = result.value.answer;
  return {
    state,
    market,
    rung: {
      after: 'relaxation',
      request,
      queryId: answer.id ?? QueryIdSchema.parse('none'),
      ids: answer.result,
      total,
      stepIndex: state.steps.length - 1,
    },
  };
};

describe('quorum', () => {
  it('a rung of 12 whose page keeps 8 stranger asks after the MAD filter stops the walk with verdict quorum and 0 further searches, and one that keeps 7 goes on', () => {
    const eight = boughtRung(12, 8);
    const stop = drive(quorumCheck(eight.state, eight.rung, ctxOf()), eight.market);
    expect(stop.result).toBe('quorum');
    expect(stop.commands.map((command) => command.kind)).toEqual(['fetch']);
    expect(eight.state.spend).toEqual({ searches: 1, fetches: 1 });
    expect(eight.state.steps[0]?.verdict).toBe('quorum');
    expect(eight.state.quorumVerdicts.get(eight.rung.queryId)).toBe(true);
    expect(eight.state.pages.get(eight.rung.queryId)).toHaveLength(12);

    const seven = boughtRung(12, 7);
    const goOn = drive(quorumCheck(seven.state, seven.rung, ctxOf()), seven.market);
    expect(goOn.result).toBe('go-on');
    expect(goOn.commands.map((command) => command.kind)).toEqual(['fetch']);
    expect(seven.state.steps[0]?.verdict).toBeNull();
    expect(seven.state.quorumVerdicts.get(seven.rung.queryId)).toBe(false);
  });

  it('asks a rung it already judged nothing again: one fetch, one verdict', () => {
    const { state, rung, market } = boughtRung(12, 8);
    drive(quorumCheck(state, rung, ctxOf()), market);
    const again = drive(quorumCheck(state, rung, ctxOf()), market);
    expect(again.result).toBe('quorum');
    expect(again.commands).toEqual([]);
    expect(state.spend.fetches).toBe(1);
  });

  it('fetches no rung under MIN_COMPARABLES or at TARGET_COMPARABLES', () => {
    for (const total of [4, 16]) {
      const { state, rung, market } = boughtRung(total, 8);
      const out = drive(quorumCheck(state, rung, ctxOf()), market);
      expect(out.result).toBe('go-on');
      expect(out.commands).toEqual([]);
      expect(state.quorumVerdicts.size).toBe(0);
    }
    const { state, rung, market } = boughtRung(15, 8);
    expect(drive(quorumCheck(state, rung, ctxOf()), market).commands).toHaveLength(1);
    expect(state.quorumVerdicts.size).toBe(1);
  });

  it('fetches the first FETCH_LIMIT ids of a rung of 15', () => {
    const { state, rung } = boughtRung(15, 8);
    const out = drive(
      quorumCheck(state, { ...rung, ids: [...rung.ids, ...rung.ids] }, ctxOf()),
      () => ({
        ok: false,
        error: {
          kind: 'transport',
          cause: 'network',
          status: null,
          detail: 'x',
          retryAfterMs: null,
        },
      }),
    );
    expect(out.commands).toEqual([
      { kind: 'fetch', queryId: rung.queryId, ids: [...rung.ids, ...rung.ids].slice(0, 20) },
    ]);
  });

  it('a failed quorum fetch is answered fetch-failed for the caller to count, judged no quorum, and the walk goes on', () => {
    const { state, rung } = boughtRung(12, 8);
    const partial: Answer = {
      ok: true,
      value: {
        listings: pageOf(8).slice(0, 3),
        missing: [],
        unasked: rung.ids.slice(3),
        complete: false,
        error: { kind: 'transport', cause: 'http', status: 502, detail: 'x', retryAfterMs: null },
        warnings: [],
        archived: [],
      },
    };
    const out = drive(quorumCheck(state, rung, ctxOf()), [partial]);
    expect(out.result).toBe('fetch-failed');
    // The driver owns the count (classify.ts): the generator alone leaves it at 0.
    expect(state.fetchFailures).toBe(0);
    expect(state.pages.size).toBe(0);
    expect(state.quorumVerdicts.get(rung.queryId)).toBe(false);
    expect(state.steps[0]?.verdict).toBeNull();
  });
});
