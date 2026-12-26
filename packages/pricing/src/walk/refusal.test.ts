// @layer unit. S4 Task 11 (spec "Refusal mapping", R37): every row of the table, and a refusal carries the spend and the tape.
import { PRICE_REFUSAL_STATUS } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import type { PricingRefusalKind } from '../types.ts';
import { errorTextOf, refuse, refusalKindOf, type RefusalCause } from './refusal.ts';
import type { Step } from './state.ts';

/** The spec's table, in its order: cause, kind. */
const TABLE = [
  ['no-sendable-stat', 'no-searchable-stat'],
  ['not-ported', 'not-ported'],
  ['rate-missing', 'no-rates'],
  ['exchange-no-exchange-prices', 'no-exchange-prices'],
  ['exchange-store-unavailable', 'store-unavailable'],
  ['exchange-no-rates', 'no-rates'],
  ['store-not-writable', 'store-unavailable'],
  ['refusal-not-waited', 'budget'],
  ['ggg-429', 'rate-limited'],
  ['session', 'session-refused'],
  ['aborted', 'stopping'],
  ['other-trade-error', 'trade-error'],
  ['refused-stopped', 'stopping'],
  ['other-upstream', 'upstream'],
] as const satisfies readonly (readonly [RefusalCause, PricingRefusalKind])[];

const stepOf = (index: number, total: number): Step => ({
  index,
  kind: 'rung0',
  mods: 3,
  dropped: [],
  softened: null,
  factor: null,
  total,
  verdict: null,
});

describe('refusal mapping', () => {
  it.each(TABLE)('%s refuses %s', (cause, kind) => {
    expect(refusalKindOf(cause)).toBe(kind);
  });

  it("has 14 rows, each kind one of S1's refusal reasons", () => {
    expect(TABLE).toHaveLength(14);
    expect(TABLE.every(([, kind]) => kind in PRICE_REFUSAL_STATUS)).toBe(true);
  });
});

describe('errorTextOf', () => {
  it('names a refused call, a failed call and an incomplete fetch', () => {
    expect(
      errorTextOf({ kind: 'refused', reason: 'budget', retryAfterMs: 500, detail: 'bank empty' }),
    ).toBe('the call was refused (budget): bank empty');
    expect(
      errorTextOf({
        kind: 'transport',
        cause: 'timeout',
        status: null,
        detail: 'no answer in 10 s',
        retryAfterMs: null,
      }),
    ).toBe('the call failed (timeout): no answer in 10 s');
    expect(errorTextOf(null)).toBe('a fetch came back incomplete');
  });
});

describe('refuse', () => {
  it('carries the kind, error, retryAfterMs, the spend and the tape as they stand', () => {
    const state = { spend: { searches: 2, fetches: 1 }, steps: [stepOf(1, 0), stepOf(2, 7)] };

    const refusal = refuse(
      { kind: 'rate-limited', error: 'GGG answered 429', retryAfterMs: 1500 },
      state,
    );

    expect(refusal).toEqual({
      kind: 'rate-limited',
      error: 'GGG answered 429',
      retryAfterMs: 1500,
      spend: { searches: 2, fetches: 1 },
      steps: [stepOf(1, 0), stepOf(2, 7)],
    });
  });

  it('is a copy: a later change to the run state does not reach the refusal', () => {
    const first = stepOf(1, 0);
    const state = { spend: { searches: 1, fetches: 0 }, steps: [first] };

    const refusal = refuse({ kind: 'budget', error: 'bank refused', retryAfterMs: 30000 }, state);
    state.spend.searches = 5;
    first.total = 99;
    state.steps.push(stepOf(2, 3));

    expect(refusal.spend).toEqual({ searches: 1, fetches: 0 });
    expect(refusal.steps).toEqual([stepOf(1, 0)]);
  });
});
