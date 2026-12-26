// @layer unit. S1 R17, AC17: PriceRefusal carries a reason with its R17 status, a 429 carries retryAfterSec, and rateLimitedRefusal builds it from milliseconds.
import { readFixture } from '@exile-workbench/config/testing';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { runCase } from '../../fixtures/mutate.ts';
import {
  PAGE_ERROR_REASONS,
  PAGE_PRICE_FILE,
  priceRefusalCases,
} from '../../fixtures/price-request.cases.ts';
import { parseJson, parseWith } from '../common/parse.ts';
import type { ContractViolation } from '../common/violation.ts';
import type { Result } from '../result.ts';
import {
  PRICE_REFUSAL_STATUS,
  PriceRefusalReasonSchema,
  PriceRefusalSchema,
  rateLimitedRefusal,
  type PriceRefusal,
} from './refusal.ts';

const errorsSchema = z.looseObject({
  errors: z.record(
    z.string(),
    z.looseObject({ status: z.int(), response: z.record(z.string(), z.unknown()) }),
  ),
});

const parseRefusal = (raw: unknown): Result<PriceRefusal, ContractViolation> =>
  parseWith(PriceRefusalSchema, 'PriceRefusal', raw);

describe('price refusal', () => {
  it('each errors case with its reason parses with the R17 status, a 429 without retryAfterSec fails, and retryAfterMs 1500 builds retryAfterSec 2', () => {
    const page = parseJson(readFixture(PAGE_PRICE_FILE), errorsSchema, 'PagePriceErrors');
    expect(page.ok).toBe(true);
    const errors = page.ok ? Object.entries(page.value.errors) : [];
    expect(new Set(errors.map(([label]) => label))).toEqual(
      new Set(Object.keys(PAGE_ERROR_REASONS)),
    );
    for (const [label, entry] of errors) {
      const reason = PAGE_ERROR_REASONS[label];
      expect(reason, label).toBeDefined();
      expect(parseRefusal({ ...entry.response, reason }).ok, label).toBe(true);
      expect(reason === undefined ? null : PRICE_REFUSAL_STATUS[reason], label).toBe(entry.status);
    }

    for (const reason of ['budget', 'rate-limited'] as const) {
      const bare = parseRefusal({ ok: false, error: 'rate limited', reason });
      expect(bare.ok ? null : bare.error.issues.map((issue) => issue.path), reason).toEqual([
        ['retryAfterSec'],
      ]);
      expect(parseRefusal({ ok: false, error: 'budget', reason, retryAfterSec: 3 }).ok).toBe(true);
    }

    const built = rateLimitedRefusal(1500);
    expect(built).toEqual({
      ok: false,
      error: 'rate limited',
      reason: 'rate-limited',
      retryAfterSec: 2,
    });
    expect(parseRefusal(built).ok).toBe(true);
  });

  it('rateLimitedRefusal carries spend only when given and never builds a retryAfterSec under 1', () => {
    expect(rateLimitedRefusal(0).retryAfterSec).toBe(1);
    expect(rateLimitedRefusal(1000).retryAfterSec).toBe(1);
    expect(rateLimitedRefusal(1001).retryAfterSec).toBe(2);
    expect(Object.hasOwn(rateLimitedRefusal(1000), 'spend')).toBe(false);
    expect(rateLimitedRefusal(2000, { searches: 1, fetches: 0 })).toEqual({
      ok: false,
      error: 'rate limited',
      reason: 'rate-limited',
      retryAfterSec: 2,
      spend: { searches: 1, fetches: 0 },
    });
  });

  it('rateLimitedRefusal throws on a non-finite retryAfterMs, a bug and not a refusal', () => {
    for (const ms of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      expect(() => rateLimitedRefusal(ms), String(ms)).toThrow(/retryAfterMs/);
    }
  });

  it('a refusal spend holds the shared Spend bounds: at most 14 searches, 10 of the walk, the retry of held rolls, 2 currency sweeps and one asked ahead in vain (S4 R13, R48, R49)', () => {
    const spent = (searches: number): unknown => ({
      ok: false,
      error: 'budget',
      reason: 'budget',
      retryAfterSec: 1,
      spend: { searches, fetches: 0 },
    });
    expect(parseRefusal(spent(14)).ok).toBe(true);
    const over = parseRefusal(spent(15));
    expect(over.ok ? null : over.error.issues.map((issue) => issue.path)).toEqual([
      ['spend', 'searches'],
    ]);
  });

  it('the status table and the reason schema name the same reasons, one-sender among them at 503', () => {
    const reasons = Object.keys(PRICE_REFUSAL_STATUS);
    expect(reasons).toHaveLength(21);
    expect(reasons.filter((reason) => !PriceRefusalReasonSchema.safeParse(reason).success)).toEqual(
      [],
    );
    expect(PRICE_REFUSAL_STATUS['one-sender']).toBe(503);
    expect(PriceRefusalReasonSchema.safeParse('paused').success).toBe(false);
  });

  it('every PriceRefusal case row passes', () => {
    const outcomes = priceRefusalCases.flatMap((schemaCase) => runCase(schemaCase));
    expect(outcomes.filter((row) => !row.passed)).toEqual([]);
    expect(outcomes).toHaveLength(16);
  });
});
