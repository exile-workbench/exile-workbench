// @layer unit. S18 R19, AC20: the old pricer's exported check parses as the old audit's parsePoe2Check did, over the old tests' rows.
import { z } from 'zod';
import { describe, expect, it } from 'vitest';
import { readFixture } from '@exile-workbench/config/testing';
import { parseJson } from '@exile-workbench/contracts';
import { parseOldCheck } from './old-check.ts';

const CaseSchema = z.array(
  z.object({
    name: z.string(),
    row: z.record(z.string(), z.unknown()),
    expect: z.record(z.string(), z.unknown()),
  }),
);

const cases = (): z.infer<typeof CaseSchema> => {
  const parsed = parseJson(
    readFixture('packages/pricing/src/grading/fixtures/old-checks.json'),
    CaseSchema,
    'OldCheckCases',
  );
  if (!parsed.ok) {
    throw new Error('old-checks.json does not parse');
  }
  return parsed.value;
};

const ROW = {
  id: 7,
  created_at: 1000,
  league: 'Dawn',
  status: 200,
  answer_status: 'ok',
  replay_of: null,
  request: JSON.stringify({
    itemText: 'Item Class: Rings\nRarity: Normal\nRuby Ring\n--------\nItem Level: 80',
  }),
  answer: JSON.stringify({
    price: { amount: 2, currency: 'divine' },
    rates: { divine: 150, exalted: 1 },
  }),
} as const;

describe('parseOldCheck', () => {
  it("each case of old-checks.json answers the old test's category, key, note, low, purpose and listingId", () => {
    const all = cases();
    expect(all.length).toBeGreaterThan(10);
    for (const c of all) {
      expect({ name: c.name, check: parseOldCheck(c.row) }).toMatchObject({
        name: c.name,
        check: c.expect,
      });
    }
  });

  it('a row with no request, an unparsable answer or a refused answer_status parses with low null and never throws, and replay_of set reads replay true', () => {
    expect(parseOldCheck(ROW)?.low).toBe(300);
    expect(parseOldCheck({ ...ROW, request: undefined })).toMatchObject({
      low: 300,
      key: null,
      note: null,
    });
    expect(parseOldCheck({ ...ROW, answer: '{not json' })?.low).toBeNull();
    expect(parseOldCheck({ ...ROW, answer_status: 'refused' })?.low).toBeNull();
    expect(
      parseOldCheck({
        ...ROW,
        answer: JSON.stringify({ price: { amount: 2, currency: 'divine' }, rates: {} }),
      })?.low,
    ).toBeNull();
    expect(parseOldCheck({ ...ROW, replay_of: 3 })?.replay).toBe(true);
    expect(parseOldCheck({ ...ROW, replay_of: null })?.replay).toBe(false);
    expect(parseOldCheck({ ...ROW, id: '7' })).toBeNull();
    expect(parseOldCheck(null)).toBeNull();
    expect(parseOldCheck('x')).toBeNull();
    const harvest = parseOldCheck({
      ...ROW,
      request: JSON.stringify({
        purpose: 'harvest',
        item: {
          shape: 'trade2',
          listing: {
            id: 'L1',
            item: {
              frameType: 2,
              name: 'Doom Loop',
              baseType: 'Ruby Ring',
              ilvl: 80,
              properties: [{ name: '[Ring|Rings]' }],
            },
          },
        },
      }),
    });
    expect(harvest).toMatchObject({
      purpose: 'harvest',
      listingId: 'L1',
      category: 'Rings',
      item: 'Doom Loop Ruby Ring',
    });
    expect(harvest?.key).toBe(['Rare', 'Doom Loop', 'Ruby Ring', '80'].join('\u0000'));
  });
});
