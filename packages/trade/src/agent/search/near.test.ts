// @layer unit. S34 R12, R13, AC13: the canonical key and the near rule (cases of the old AgentQueryNearTests).
import { parseJsonText } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { canonicalOf, hashOf, shapeHashOf } from './canonical.ts';
import {
  isNear,
  MAX_NEAR_ID_DIFFERENCE,
  NEAR_DIFFERING_WEIGHT_SHARE,
  NEAR_WEIGHT_TOLERANCE,
} from './near.ts';

const jsonOf = (text: string): unknown => {
  const parsed = parseJsonText(text);
  if (!parsed.ok) {
    throw new Error(parsed.error);
  }
  return parsed.value;
};

type Filter = { id: string; value: Record<string, unknown>; disabled?: boolean };

const body = (filters: readonly Filter[]): unknown => ({
  query: {
    status: { option: 'securable' },
    stats: [{ type: 'weight', value: { min: 200 }, filters }],
  },
  sort: { price: 'asc' },
});

const weighted = (ids: readonly string[], weight: (i: number) => number = () => 1): Filter[] =>
  ids.map((id, i) => ({ id, value: { weight: weight(i) } }));

const ids = (prefix: string, n: number): string[] =>
  Array.from({ length: n }, (_, i) => `${prefix}.stat_${String(i)}`);

describe('canonical key', () => {
  it('two bodies differing in key order and whitespace share one hash; a value change does not', () => {
    const a: unknown = jsonOf(
      '{"sort":{"price":"asc"},"query":{"type":"Opal Ring","status":{"option":"securable"}}}',
    );
    const b: unknown = jsonOf(
      ' { "query" : { "status":{"option":"securable"}, "type":"Opal Ring" }, "sort":{"price":"asc"} } ',
    );
    expect(canonicalOf(a)).toBe(
      '{"query":{"status":{"option":"securable"},"type":"Opal Ring"},"sort":{"price":"asc"}}',
    );
    expect(hashOf(canonicalOf(a))).toBe(hashOf(canonicalOf(b)));
    expect(hashOf(canonicalOf(a))).toMatch(/^[0-9a-f]{64}$/);
    const c: unknown = jsonOf('{"query":{"type":"Coral Ring","status":{"option":"securable"}}}');
    expect(hashOf(canonicalOf(c))).not.toBe(hashOf(canonicalOf(a)));
  });

  it('the shape hash empties only the weighted-sum filters and is null without such a group', () => {
    const one = body(weighted(ids('explicit', 3)));
    const other = body(weighted(ids('pseudo', 5), () => 2));
    expect(shapeHashOf(one)).toBe(shapeHashOf(other));
    expect(shapeHashOf({ query: { status: { option: 'securable' } } })).toBeNull();
    const floor = {
      query: {
        status: { option: 'securable' },
        stats: [{ type: 'weight', value: { min: 300 }, filters: [] }],
      },
      sort: { price: 'asc' },
    };
    expect(shapeHashOf(floor)).not.toBe(shapeHashOf(one));
  });
});

describe('near anchor', () => {
  it('3 light ids differing with 10 shared and weights within 0.5 percent match near, 5 ids, a 2 percent weight or a disabled member do not (cases of old AgentQueryNearTests, R13 amended)', () => {
    const shared = ids('explicit', 10);
    // The differing ids are the light tail PoB's cut moves: 0.05 each against a shared sum of 14.5.
    const tail = (i: number): number => (i < 10 ? 1 + i / 10 : 0.05);
    const anchor = body(weighted([...shared, 'pseudo.a', 'pseudo.b'], tail));
    const near = body(weighted([...shared, 'pseudo.c'], (i) => tail(i) * 1.005));
    expect(isNear(anchor, near)).toBe(true);

    const base = body(weighted([...shared, 'pseudo.a', 'pseudo.b']));
    const fiveOff = body(weighted([...shared, 'pseudo.c', 'pseudo.d', 'pseudo.e']));
    expect(isNear(base, fiveOff)).toBe(false);

    const heavy = body(weighted(shared, (i) => (i === 0 ? 1.02 : 1)));
    expect(isNear(body(weighted(shared)), heavy)).toBe(false);

    const disabled = body([
      ...weighted(shared.slice(1)),
      { id: shared[0] ?? '', value: { weight: 1 }, disabled: true },
    ]);
    expect(isNear(body(weighted(shared)), disabled)).toBe(false);
  });

  it('a dropped heavy stat is never near: the 19.12.2026 staff search without its second weight-16 stat (R13 amended)', () => {
    const staff = [
      { id: 'explicit.stat_2886964002', value: { weight: 0.62 } },
      { id: 'explicit.stat_2891184298', value: { weight: 0.6 } },
      { id: 'explicit.stat_124131830', value: { weight: 16 } },
      { id: 'explicit.stat_591105508', value: { weight: 16 } },
      { id: 'explicit.stat_extra_damage_a', value: { weight: 0.75 } },
      { id: 'explicit.stat_extra_damage_b', value: { weight: 0.75 } },
      { id: 'explicit.stat_extra_damage_c', value: { weight: 0.75 } },
    ];
    const withHeavy = body(staff);
    const withoutHeavy = body(staff.filter((f) => f.id !== 'explicit.stat_591105508'));
    expect(isNear(withHeavy, withoutHeavy)).toBe(false);
    expect(isNear(withoutHeavy, withHeavy)).toBe(false);
  });

  it('the differing ids may carry at most 2 percent of the larger weight sum of their group, and a group of no weight is never near', () => {
    expect(NEAR_DIFFERING_WEIGHT_SHARE).toBe(0.02);
    const shared = weighted(ids('explicit', 10), (i) => (i === 0 ? 8 : 10));
    // Sums: 98 + 2 = 100 against 98; the dropped id carries exactly 2 % of the larger sum.
    const atBound = body([...shared, { id: 'pseudo.a', value: { weight: 2 } }]);
    expect(isNear(body(shared), atBound)).toBe(true);
    const pastBound = body([...shared, { id: 'pseudo.a', value: { weight: 2.1 } }]);
    expect(isNear(body(shared), pastBound)).toBe(false);
    // A negative weight counts by its size: dropping -2.1 moves the sum as much as dropping 2.1.
    const negative = body([...shared, { id: 'pseudo.a', value: { weight: -2.1 } }]);
    expect(isNear(body(shared), negative)).toBe(false);
    const zero = weighted(ids('explicit', 10), () => 0);
    expect(isNear(body(zero), body([...zero, { id: 'pseudo.a', value: { weight: 0 } }]))).toBe(
      false,
    );
  });

  it('the bounds are the old service constants, and two small groups with nothing shared are not one question', () => {
    expect(MAX_NEAR_ID_DIFFERENCE).toBe(4);
    expect(NEAR_WEIGHT_TOLERANCE).toBe(0.01);
    expect(isNear(body(weighted(['a', 'b'])), body(weighted(['c', 'd'])))).toBe(false);
    expect(isNear(body(weighted(ids('x', 4))), body(weighted(ids('x', 4))))).toBe(true);
    expect(isNear({ query: {} }, { query: {} })).toBe(false);
  });
});
