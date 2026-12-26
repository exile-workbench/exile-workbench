// @layer unit. S15c R1, R2, R3 / AC1, AC2, AC3: the Economy query coerces and refuses, every fixture answer parses and its mutations refuse.
import { readFixture } from '@exile-workbench/config/testing';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { parseJson } from '../common/parse.ts';
import { EconomyAnswerSchema, EconomyQuerySchema } from './index.ts';

const FixtureSchema = z.strictObject({
  cases: z.array(z.strictObject({ name: z.string(), answer: z.record(z.string(), z.unknown()) })),
});

const cases = (): readonly {
  readonly name: string;
  readonly answer: Record<string, unknown>;
}[] => {
  const parsed = parseJson(
    readFixture('packages/contracts/fixtures/economy/economy-answer.json'),
    FixtureSchema,
    'economy fixture',
  );
  if (!parsed.ok) {
    throw new Error('the economy fixture does not parse');
  }
  return parsed.value.cases;
};

const answerOf = (name: string): Record<string, unknown> => {
  const found = cases().find((c) => c.name === name);
  if (found === undefined) {
    throw new Error(`no fixture case ${name}`);
  }
  return structuredClone(found.answer);
};

const parses = (schema: z.ZodType, value: unknown): boolean => schema.safeParse(value).success;

const rowsOf = z.array(z.record(z.string(), z.unknown()));
const MutableReadySchema = z.looseObject({ rows: rowsOf, categories: rowsOf });

describe('EconomyQuerySchema', () => {
  it('coerces limit 100 offset 0 minChaos 2.5 with sort chaos and dir desc, and refuses limit 0, limit 5001, offset -1, minChaos NaN, sort price, dir up, a 65-character category, a 101-character q and an unknown key', () => {
    expect(EconomyQuerySchema.parse({ limit: '100', offset: '0', minChaos: '2.5' })).toEqual({
      limit: 100,
      offset: 0,
      minChaos: 2.5,
      sort: 'chaos',
      dir: 'desc',
    });
    const refused = [
      { limit: '0' },
      { limit: '5001' },
      { offset: '-1' },
      { minChaos: 'NaN' },
      { sort: 'price' },
      { dir: 'up' },
      { category: 'c'.repeat(65) },
      { q: 'q'.repeat(101) },
      { league: 'Standard' },
    ];
    expect(refused.map((query) => parses(EconomyQuerySchema, query))).toEqual(
      refused.map(() => false),
    );
    expect(parses(EconomyQuerySchema, { category: 'c'.repeat(64), q: 'q'.repeat(100) })).toBe(true);
  });
});

describe('EconomyAnswerSchema', () => {
  it('every case of economy/economy-answer.json parses, and a zero chaos, thin over lines, a null pass under ready, a pass under no-pass and an extra row key refuse', () => {
    expect(cases().map((c) => [c.name, parses(EconomyAnswerSchema, c.answer)])).toEqual([
      ['ready', true],
      ['no-league', true],
      ['no-pass', true],
      ['unreadable', true],
    ]);
    const ready = (): z.infer<typeof MutableReadySchema> =>
      MutableReadySchema.parse(answerOf('ready'));

    const zeroChaos = ready();
    zeroChaos.rows[0] = { ...zeroChaos.rows[0], chaos: 0 };
    const thinOver = ready();
    thinOver.categories[0] = { ...thinOver.categories[0], thin: 3 };
    const nullPass = { ...ready(), pass: null };
    const passUnderNoPass = { ...answerOf('no-pass'), pass: { id: 1, ts: 1, downloadedMs: 1 } };
    const extraKey = ready();
    extraKey.rows[0] = { ...extraKey.rows[0], icon: 'x' };

    expect(
      [zeroChaos, thinOver, nullPass, passUnderNoPass, extraKey].map((a) =>
        parses(EconomyAnswerSchema, a),
      ),
    ).toEqual([false, false, false, false, false]);
  });

  it('the ready case of economy/economy-answer.json holds a thin line, a unique line with a variant, a null last7Pct and a series with an inner null', () => {
    const answer = EconomyAnswerSchema.parse(answerOf('ready'));
    expect(answer.rows.some((r) => r.thin)).toBe(true);
    expect(answer.rows.some((r) => r.category.startsWith('Unique') && r.variant !== null)).toBe(
      true,
    );
    expect(answer.rows.some((r) => r.last7Pct === null)).toBe(true);
    const innerNull = (series: readonly (number | null)[]): boolean => {
      const known = series.flatMap((p, i) => (p === null ? [] : [i]));
      const first = known[0] ?? 0;
      const last = known.at(-1) ?? 0;
      return series.some((p, i) => p === null && i > first && i < last);
    };
    expect(answer.rows.some((r) => innerNull(r.series))).toBe(true);
    expect(answer.rows).toHaveLength(3);
  });
});
