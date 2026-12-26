// @layer unit. S18 R16-R23, AC23: each truth source's pairs and counts from its candidates, and no truth moves with our own answers.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  harvestPairs,
  ledgerPairs,
  notePairs,
  oldNotePairs,
  vanishPairs,
  type GradedCheck,
  type HarvestIn,
  type OldIn,
} from './pairs.ts';
import type { TruthRule } from './rule.ts';

const RULE: TruthRule = {
  id: 'truth-rule-v1',
  game: 'poe2',
  bar: 20,
  worst: 40,
  harvestMaxAgeMs: 172_800_000,
  sources: ['vanish', 'ledger', 'note', 'old-note', 'harvest'],
  text: 'v1',
} as const;

const VECTOR = JSON.stringify([
  { id: 'b', text: 'two', min: 2 },
  { id: 'a', text: 'one', min: 1 },
]);
const CANONICAL = JSON.stringify([
  { id: 'a', text: 'one', min: 1 },
  { id: 'b', text: 'two', min: 2 },
]);

const check = (over: Partial<GradedCheck> = {}): GradedCheck => ({
  id: 1,
  ts: 1,
  itemText: 'Item Class: Rings\nRarity: Rare\nDoom Loop\nRuby Ring\n--------\nItem Level: 80',
  category: 'Rings',
  rulesV: 3,
  low: 40,
  rateDivine: 150,
  rateExalted: 2,
  modVector: VECTOR,
  ...over,
});

const oldCheck = (over: Partial<HarvestIn> = {}): HarvestIn => ({
  id: 9,
  ts: 1_000_000_000,
  category: 'Rings',
  item: 'Ruby Ring',
  note: '~b/o 2 divine',
  low: 40,
  rateDivine: 150,
  rateExalted: 2,
  askTs: 1_000_000_000 - 172_800_000,
  askAmount: 3,
  askCurrency: 'chaos',
  ...over,
});

describe('vanishPairs', () => {
  it("vanish rows at 10, 20 and 40 of the check's vector make one pair of truth 20, a row of another vector counts modVectorMismatch, a null ask_chaos unconverted, an ungraded prior check noPrice", () => {
    const c = check();
    const out = vanishPairs([
      { priorCheckId: 1, modVector: CANONICAL, askChaos: 10, check: c },
      { priorCheckId: 1, modVector: CANONICAL, askChaos: 40, check: c },
      { priorCheckId: 1, modVector: CANONICAL, askChaos: 20, check: c },
      { priorCheckId: 1, modVector: '[]', askChaos: 5, check: c },
      { priorCheckId: 1, modVector: CANONICAL, askChaos: null, check: c },
      { priorCheckId: 2, modVector: CANONICAL, askChaos: 7, check: null },
    ]);
    expect(out.pairs).toEqual([
      {
        arm: 'rules-v3',
        source: 'vanish',
        checkId: 1,
        category: 'Rings',
        item: 'Doom Loop Ruby Ring',
        low: 40,
        truth: 20,
      },
    ]);
    expect(out.counts).toEqual({ modVectorMismatch: 1, unconverted: 1, noPrice: 1 });
  });
});

describe('ledgerPairs', () => {
  it('an exported sale counts exported, a null check counts unmatched, an ungraded one noPrice, a currency toChaos refuses unconverted, else one pair per sale', () => {
    const c = check({ rulesV: null });
    const out = ledgerPairs([
      { priceAmount: 2, priceCurrency: 'divine', exported: true, matched: true, check: c },
      { priceAmount: 2, priceCurrency: 'divine', exported: false, matched: false, check: null },
      { priceAmount: 2, priceCurrency: 'divine', exported: false, matched: true, check: null },
      {
        priceAmount: 2,
        priceCurrency: 'no-such-currency',
        exported: false,
        matched: true,
        check: c,
      },
      { priceAmount: 2, priceCurrency: 'divine', exported: false, matched: true, check: c },
    ]);
    expect(out.pairs.map((p) => [p.arm, p.truth])).toEqual([['rules-v-null', 300]]);
    expect(out.counts).toEqual({ exported: 1, unmatched: 1, noPrice: 1, unconverted: 1 });
  });
});

describe('notePairs', () => {
  it("a note through the check's divine rate makes the truth, an unparsable note counts unconverted", () => {
    const out = notePairs(
      [
        check({ id: 1, itemText: 'Rarity: Rare\nDoom Loop\n--------\nNote: ~b/o 3 divine' }),
        check({ id: 2, itemText: 'Rarity: Rare\nDoom Loop\n--------\nNote: ~price 2 shard' }),
        check({ id: 3, itemText: 'Rarity: Rare\nDoom Loop\n--------\nNote: ask me' }),
      ].map((c) => ({ ...c, earlier: [] })),
    );
    expect(out.pairs.map((p) => [p.checkId, p.truth])).toEqual([[1, 450]]);
    expect(out.counts).toEqual({ unconverted: 2, echo: 0 });
  });

  it('M2 review C-S1: a note whose ask equals an earlier check band.low through that check rates is an echo, a note at another price stays', () => {
    const noted = (id: number, n: string): GradedCheck =>
      check({ id, ts: 30, itemText: `Rarity: Rare\nDoom Loop\n--------\nNote: ${n}` });
    // 3 divine at the earlier check's 120 = its band.low 360: the user copied our answer.
    const echoed = { ts: 10, low: 360, rateDivine: 120, rateExalted: 2 };
    const earlier = [echoed, { ts: 20, low: 999, rateDivine: 150, rateExalted: 2 }];
    const out = notePairs([
      { ...noted(1, '~b/o 3 divine'), earlier },
      { ...noted(2, '~b/o 5 divine'), earlier },
      { ...noted(3, '~b/o 3 divine'), earlier: [{ ...echoed, ts: 30 }] },
    ]);
    expect(out.pairs.map((p) => [p.checkId, p.truth])).toEqual([
      [2, 750],
      [3, 450],
    ]);
    expect(out.counts).toEqual({ unconverted: 0, echo: 1 });
  });
});

describe('oldNotePairs', () => {
  it('one pair per old key from its candidate', () => {
    const rows: OldIn[] = [oldCheck({ id: 5 }), oldCheck({ id: 6, note: '~b/o 1 shard' })];
    const out = oldNotePairs(rows);
    expect(out.pairs).toEqual([
      {
        arm: 'old-pricer',
        source: 'old-note',
        checkId: 5,
        category: 'Rings',
        item: 'Ruby Ring',
        low: 40,
        truth: 300,
      },
    ]);
    expect(out.counts).toEqual({ unconverted: 1 });
  });
});

describe('harvestPairs', () => {
  it('an ask 48 h before the check pairs, 48 h and 1 ms counts stale, no ask unmatched, no low noPrice', () => {
    const t = 1_000_000_000;
    const out = harvestPairs(
      [
        oldCheck({ id: 1 }),
        oldCheck({ id: 2, askTs: t - 172_800_001 }),
        oldCheck({ id: 3, askTs: null, askAmount: null, askCurrency: null }),
        oldCheck({ id: 4, low: null }),
        oldCheck({ id: 5, askCurrency: 'shard' }),
      ],
      RULE,
    );
    expect(out.pairs.map((p) => [p.checkId, p.truth])).toEqual([[1, 3]]);
    expect(out.counts).toEqual({ noPrice: 1, unmatched: 1, stale: 1, unconverted: 1 });
  });
});

describe('truth source', () => {
  it("a property run changing every check's low and every answer leaves every pair's truth unchanged", () => {
    const truths = (low: number): readonly number[] => {
      const c = check({ low, itemText: 'Rarity: Rare\nX\n--------\nNote: ~b/o 2 exalted' });
      return [
        ...vanishPairs([{ priorCheckId: 1, modVector: CANONICAL, askChaos: 12, check: c }]).pairs,
        ...ledgerPairs([
          { priceAmount: 5, priceCurrency: 'chaos', exported: false, matched: true, check: c },
        ]).pairs,
        ...notePairs([{ ...c, earlier: [] }]).pairs,
        ...oldNotePairs([oldCheck({ low })]).pairs,
        ...harvestPairs([oldCheck({ low })], RULE).pairs,
      ].map((p) => p.truth);
    };
    const base = truths(40);
    expect(base).toHaveLength(5);
    fc.assert(
      fc.property(fc.double({ min: 0.01, max: 1e6, noNaN: true }), (low) => {
        expect(truths(low)).toEqual(base);
      }),
    );
  });
});
