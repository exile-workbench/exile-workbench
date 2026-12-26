// @layer unit. S12b R21: the My market answer parses strict and refuses its mutations at their paths.
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { readFixture } from '@exile-workbench/config/testing';
import { myMarketAnswerCase } from '../../fixtures/market-watch.cases.ts';
import { runCase } from '../../fixtures/mutate.ts';
import { parseJson } from '../common/parse.ts';
import { MyMarketAnswerSchema } from './index.ts';

const FILE = 'packages/contracts/fixtures/market-watch/my-market.json';

describe('my market contract', () => {
  it('my-market.json parses with a priced row and a priced never row, a row without verdict fails, a nextCut with due missing fails, and the refused mutation rows of market-watch.cases.ts each fail', () => {
    const parsed = parseJson(readFixture(FILE), MyMarketAnswerSchema, 'MyMarketAnswer');
    expect(parsed.ok).toBe(true);
    expect(parsed.ok ? parsed.value.rows.map((r) => r.priced) : []).toEqual(['replay', 'never']);

    const rows = runCase(myMarketAnswerCase);
    expect(rows.filter((r) => r.row === 'fixture').map((r) => r.passed)).toEqual([true]);
    const mutations = rows.filter((r) => r.row === 'mutation');
    expect(mutations.map((r) => r.label)).toContain('delete rows.0.verdict');
    expect(mutations.map((r) => r.label)).toContain('delete rows.0.nextCut.due');
    expect(mutations).toHaveLength(myMarketAnswerCase.mutations.length);
    expect(mutations.filter((r) => !r.passed).map((r) => r.label)).toEqual([]);
  });

  it('my-market.json parses with one sold row and one sold null row, and a row without sold fails', () => {
    const raw = parseJson(readFixture(FILE), z.unknown(), 'my-market.json');
    const parsed = MyMarketAnswerSchema.safeParse(raw.ok ? raw.value : null);
    expect(parsed.success ? parsed.data.rows.map((r) => r.sold) : []).toEqual([
      { at: 1_793_106_000_000, amount: 3, currency: 'exalted' },
      null,
    ]);
    const answer = z
      .looseObject({ rows: z.array(z.looseObject({})) })
      .parse(raw.ok ? raw.value : null);
    const withoutSold = {
      ...answer,
      rows: answer.rows.map((row, index) =>
        index === 0
          ? Object.fromEntries(Object.entries(row).filter(([key]) => key !== 'sold'))
          : row,
      ),
    };
    const refused = MyMarketAnswerSchema.safeParse(withoutSold);
    expect(refused.success ? [] : refused.error.issues.map((issue) => issue.path)).toEqual([
      ['rows', 0, 'sold'],
    ]);
  });
});
