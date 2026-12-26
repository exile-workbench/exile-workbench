// @layer unit. The rate-limit header parser (R3): AC3 the recorded fixture, AC4 the malformed inputs, AC5 the restriction.
import { readFixture } from '@exile-workbench/config/testing';
import { parseJson } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { parseRateHeaders, type ParsedRate, type ParsedWindow } from './headers.ts';

const FixtureSchema = z.object({
  cases: z.array(
    z.object({
      name: z.string(),
      headers: z.record(z.string(), z.string()),
      windows: z.array(z.object({ max: z.int(), periodSeconds: z.int(), used: z.int() })),
      availableNow: z.int().nullable(),
    }),
  ),
});

const fixtureCases = (): z.infer<typeof FixtureSchema>['cases'] => {
  const parsed = parseJson(
    readFixture('packages/trade/src/testing/fixtures/rate-limit-headers.json'),
    FixtureSchema,
    'rate-limit-headers fixture',
  );
  if (!parsed.ok) {
    throw new Error('the rate-limit-headers fixture does not parse');
  }
  return parsed.value.cases;
};

// The reference client's availableNow: the smallest free count over the windows, null with no window.
const availableNow = (windows: readonly ParsedWindow[]): number | null =>
  windows.length === 0 ? null : Math.min(...windows.map((w) => Math.max(0, w.max - w.used)));

const parsedOk = (headers: Record<string, string>, status = 200): ParsedRate => {
  const parsed = parseRateHeaders(headers, status);
  if (parsed === null) {
    throw new Error('expected an observation');
  }
  return parsed;
};

describe('headers', () => {
  it('each of the 5 cases of rate-limit-headers.json yields its windows, used counts and availableNow', () => {
    const cases = fixtureCases();
    expect(cases).toHaveLength(5);
    for (const c of cases) {
      const windows = parseRateHeaders(c.headers, 200)?.windows ?? [];
      expect(
        windows.map((w) => ({ max: w.max, periodSeconds: w.periodMs / 1000, used: w.used })),
        c.name,
      ).toEqual(c.windows);
      expect(availableNow(windows), c.name).toBe(c.availableNow);
    }
  });

  it('a rule the site names self is read under another name and an empty one is no rule, so neither is taken for a window of ours', () => {
    const parsed = parsedOk({
      'X-Rate-Limit-Rules': 'self,,Ip',
      'X-Rate-Limit-Self': '5:10:60',
      'X-Rate-Limit-Self-State': '2:10:0',
      'X-Rate-Limit-': '9:9:9',
      'X-Rate-Limit-Ip': '8:10:60',
    });
    expect(parsed.windows.map((w) => `${w.rule} ${String(w.max)} ${String(w.used)}`)).toEqual([
      'site-self 5 2',
      'Ip 8 0',
    ]);
  });

  it('a missing Rules header, a rule without its limit header, a missing state, a triple with an inner space and Retry-After 0 are not-an-observation, skipped, 0 used, dropped and ignored', () => {
    expect(
      parseRateHeaders({ 'X-Rate-Limit-Ip': '5:10:60', 'X-Rate-Limit-Ip-State': '1:10:0' }, 200),
    ).toBeNull();

    const skipped = parsedOk({
      'X-Rate-Limit-Rules': 'Account,Ip',
      'X-Rate-Limit-Ip': '5:10:60',
      'X-Rate-Limit-Ip-State': '1:10:0',
    });
    expect(skipped.windows).toEqual([
      { rule: 'Ip', max: 5, periodMs: 10000, timeoutMs: 60000, used: 1 },
    ]);

    const noState = parsedOk({
      'x-rate-limit-rules': 'Ip',
      'x-rate-limit-ip': '5:10:60,15:60:300',
    });
    expect(noState.windows.map((w) => w.used)).toEqual([0, 0]);

    const inner = parsedOk({
      'X-Rate-Limit-Rules': 'Ip',
      'X-Rate-Limit-Ip': '5:10:60,15: 60:300,30:300:1800',
      'X-Rate-Limit-Ip-State': '1:10:0,2:60:0,5 :300:0',
    });
    expect(inner.windows.map((w) => [w.max, w.used])).toEqual([
      [5, 1],
      [30, 0],
    ]);

    const retryZero = parseRateHeaders({ 'Retry-After': '0' }, 200);
    expect(retryZero).toBeNull();
    const retryWithRules = parsedOk({
      'X-Rate-Limit-Rules': 'Ip',
      'X-Rate-Limit-Ip': '5:10:60',
      'Retry-After': '0',
    });
    expect(retryWithRules.retryAfterMs).toBe(0);
    expect(parseRateHeaders({ 'Retry-After': '-5' }, 200)).toBeNull();
    expect(parsedOk({ 'Retry-After': '30' }).retryAfterMs).toBe(30000);
    expect(parsedOk({}, 429)).toEqual({
      windows: [],
      retryAfterMs: 0,
      restrictionMs: 0,
      aboutPacing: true,
    });
  });

  it('a third state component of 120 beside 30 is a 120000 ms restriction and a negative one is 0', () => {
    const restricted = parsedOk({
      'X-Rate-Limit-Rules': 'Ip,Account',
      'X-Rate-Limit-Ip': '5:10:60,15:60:300',
      'X-Rate-Limit-Ip-State': '6:10:30,3:60:0',
      'X-Rate-Limit-Account': '3:5:60',
      'X-Rate-Limit-Account-State': '4:5:120',
    });
    expect(restricted.restrictionMs).toBe(120000);

    const negative = parsedOk({
      'X-Rate-Limit-Rules': 'Ip',
      'X-Rate-Limit-Ip': '5:10:60',
      'X-Rate-Limit-Ip-State': '1:10:-120',
    });
    expect(negative.restrictionMs).toBe(0);
    expect(negative.windows.map((w) => w.used)).toEqual([1]);
  });

  it('one rule with state 6:10:120,3:60:30 restricts for the larger 120000 ms', () => {
    const restricted = parsedOk({
      'X-Rate-Limit-Rules': 'Ip',
      'X-Rate-Limit-Ip': '5:10:60,15:60:300',
      'X-Rate-Limit-Ip-State': '6:10:120,3:60:30',
    });
    expect(restricted.restrictionMs).toBe(120000);
  });
});
