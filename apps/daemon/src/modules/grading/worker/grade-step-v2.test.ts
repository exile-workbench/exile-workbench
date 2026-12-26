// @layer module. S18 R31, R34, AC29, AC33: step 4 under rule v2 over archived searches: the vanish source reads repeated pages, and every pair names its rule.
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { parseJson } from '@exile-workbench/contracts';
import { TruthRuleSchema } from '@exile-workbench/pricing';
import { checkRow, type Row } from '../../../../test/grading-seed.ts';
import { SEARCH_STREAM } from './grade-step.ts';
import { graded, source } from './grade-step.testing.ts';

const HOUR = 3_600_000;
const V1 = TruthRuleSchema.parse({
  id: 'truth-rule-v1',
  game: 'poe2',
  bar: 20,
  worst: 40,
  harvestMaxAgeMs: 172_800_000,
  sources: ['vanish', 'note'],
  text: 'v1',
});

/** A vanish of rule v1's table, on check 1's own mod vector. */
const stored = (listing: string, ask: number): Row => ({
  ts: 500,
  league: 'Dawn',
  listing_id: listing,
  mod_vector: JSON.stringify([{ id: 'explicit.a', text: '+# to Life', min: 30 }]),
  prior_check_id: 1,
  check_id: 1,
  ask_amount: ask,
  ask_currency: 'chaos',
  ask_chaos: ask,
});

describe('gradeStep under rule v2', () => {
  const V2 = TruthRuleSchema.parse({
    ...V1,
    id: 'truth-rule-v2',
    repeats: {
      minGapMs: 2 * HOUR,
      maxGapMs: 168 * HOUR,
      shuffle: { runs: 100, seed: 1, maxShare: 0.05 },
    },
  });
  const bodyOf = (sort: string): string =>
    JSON.stringify({ query: { status: { option: 'securable' } }, sort: { price: sort } });
  const search = (
    ts: number,
    ids: readonly string[],
    over: Readonly<Record<string, unknown>> = {},
  ): string =>
    JSON.stringify({
      v: 1,
      ts,
      league: 'Dawn',
      status: 200,
      requestBody: bodyOf('asc'),
      body: JSON.stringify({ id: 'q1', result: ids, total: 5000 }),
      ...over,
    });
  const priced = (ts: number, sort = 'asc'): Row => {
    const row = checkRow({ ts, hash: `h${String(ts)}` });
    const answer = parseJson(String(row['answer']), z.looseObject({}), 'Answer');
    return {
      ...row,
      answer: JSON.stringify({
        ...(answer.ok ? answer.value : {}),
        queryId: 'q1',
        queryBody: bodyOf(sort),
        listings: [
          { id: 'a', chaos: 30 },
          { id: 'b', chaos: 60 },
          { id: 'c', chaos: 90 },
        ],
      }),
    };
  };

  it('the vanish source pairs a check with the next archived search of its body, reads no market_vanishes row of rule v1, and a page of another league, sort or status takes no part', async () => {
    const at = 10 * HOUR;
    const out = await graded(
      V2,
      {
        price_checks: [priced(at + 1), priced(at + 2, 'desc')],
        market_vanishes: [stored('A', 10), stored('B', 20)],
      },
      {
        [SEARCH_STREAM]: [
          search(at, ['a', 'b', 'c']),
          search(at, ['a', 'b', 'c'], { requestBody: bodyOf('desc') }),
          search(at + 3 * HOUR, [], { league: 'Standard' }),
          search(at + 3 * HOUR, [], { status: 429, body: null }),
          search(at + 4 * HOUR, ['b', 'c', 'd'], {
            body: JSON.stringify({ id: 'q1', result: ['b', 'c', 'd'], total: 3 }),
          }),
          search(at + 4 * HOUR, ['c'], { requestBody: bodyOf('desc') }),
          search(at + 5 * HOUR, [], { body: '<html>' }),
          '{"v":1}',
        ],
      },
    );
    const made = out.sources.filter((s) => s.source === 'vanish');
    expect(made).toEqual([
      expect.objectContaining({
        arm: 'rules-v2',
        pages: [],
        counts: {
          noSearch: 1,
          notRepeated: 0,
          overlap: 0,
          uniform: 0,
          oneSided: 0,
          unparsed: 2,
        },
      }),
      {
        arm: 'rules-v1',
        source: 'vanish',
        counts: {},
        shuffle: { runs: 100, seed: 1, maxShare: 0.05 },
        pages: [
          {
            rule: 'truth-rule-v2',
            arm: 'rules-v1',
            checkId: 1,
            category: 'Rings',
            item: 'Doom Loop Ruby Ring',
            low: 40,
            asks: [
              { chaos: 30, gone: true },
              { chaos: 60, gone: false },
              { chaos: 90, gone: false },
            ],
          },
        ],
      },
    ]);
  });

  it("every truth pair names the run's rule", async () => {
    const note = 'Item Class: Rings\nRarity: Rare\nDoom Loop\n--------\nNote: ~b/o 3 divine';
    const rows = { price_checks: [checkRow({ ts: 1, text: note })] };
    expect(source(await graded(V2, rows), 'note').pairs.map((p) => p.rule)).toEqual([
      'truth-rule-v2',
    ]);
    expect(source(await graded(V1, rows), 'note').pairs.map((p) => p.rule)).toEqual([
      'truth-rule-v1',
    ]);
  });
});
