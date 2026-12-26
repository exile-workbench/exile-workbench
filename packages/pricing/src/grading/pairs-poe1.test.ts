// @layer unit. S30 R9, D-S30P-2: PoE1's pairs: a check with no exalted rate, the echo rule by the divine rate, and the vanish truth over both tables.
import { describe, expect, it } from 'vitest';
import { toChaos } from './convert.ts';
import {
  ledgerPairs,
  notePairs,
  vanishPairs,
  type GradedCheck,
  type ScanVanishIn,
} from './pairs.ts';

const check = (over: Partial<GradedCheck> = {}): GradedCheck => ({
  id: 1,
  ts: 100,
  itemText: 'Item Class: Rings\nRarity: Rare\nDoom Loop\nRuby Ring',
  category: 'Ring',
  rulesV: 1,
  low: 40,
  rateDivine: 200,
  rateExalted: null,
  modVector: '[]',
  ...over,
});

const scan = (over: Partial<ScanVanishIn> = {}): ScanVanishIn => ({
  askAmount: 50,
  askCurrency: 'chaos',
  check: check(),
  ...over,
});

const note = (ask: string): string => `Item Class: Rings\nRarity: Rare\nDoom Loop\nNote: ${ask}`;

describe('PoE1 conversion', () => {
  it('with no exalted rate chaos and divine convert, exalted and any other currency answer null', () => {
    const rates = { divine: 200, exalted: null } as const;
    expect(toChaos(3, 'chaos', rates)).toBe(3);
    expect(toChaos(3, 'divine', rates)).toBe(600);
    expect(toChaos(3, 'exalted', rates)).toBeNull();
    expect(toChaos(3, 'mirror', rates)).toBeNull();
  });
});

describe('PoE1 ledger pairs', () => {
  it('a sale in chaos and one in divine convert by the divine rate alone, one in exalted counts unconverted', () => {
    const sale = (priceCurrency: string) => ({
      priceAmount: 2,
      priceCurrency,
      exported: false,
      matched: true,
      check: check(),
    });
    const out = ledgerPairs([sale('chaos'), sale('divine'), sale('exalted')]);
    expect(out.pairs.map((p) => p.truth)).toEqual([2, 400]);
    expect(out.counts).toEqual({ exported: 0, unmatched: 0, noPrice: 0, unconverted: 1 });
  });
});

describe('PoE1 note pairs', () => {
  const noted = (ask: string) => ({
    ...check({ itemText: note(ask) }),
    earlier: [{ ts: 50, low: 400, rateDivine: 200, rateExalted: null }],
  });

  it('a note equal to an earlier band with no exalted rate counts echo, in divine and in chaos, and another ask is a pair', () => {
    for (const ask of ['~price 2 divine', '~b/o 400 chaos']) {
      const echoed = notePairs([noted(ask)], 'poe1');
      expect([ask, echoed.pairs, echoed.counts]).toEqual([ask, [], { unconverted: 0, echo: 1 }]);
    }
    const own = notePairs([noted('~price 3 divine')], 'poe1');
    expect(own.pairs.map((p) => p.truth)).toEqual([600]);
    expect(own.counts).toEqual({ unconverted: 0, echo: 0 });
  });

  it("PoE2's test stays: the same earlier band with no exalted rate is no echo", () => {
    expect(notePairs([noted('~price 2 divine')]).counts).toEqual({ unconverted: 0, echo: 0 });
  });

  it('an earlier band with no divine rate is no echo', () => {
    const row = {
      ...noted('~b/o 400 chaos'),
      earlier: [{ ts: 50, low: 400, rateDivine: null, rateExalted: null }],
    };
    expect(notePairs([row], 'poe1').counts).toEqual({ unconverted: 0, echo: 0 });
  });
});

describe('PoE1 vanish pairs', () => {
  const marketRow = (askChaos: number, modVector = '[]') => ({
    priorCheckId: 1,
    modVector,
    askChaos,
    check: check(),
  });

  it('with no scan rows handed the counts are PoE2 three only', () => {
    expect(vanishPairs([marketRow(10)]).counts).toEqual({
      modVectorMismatch: 0,
      unconverted: 0,
      noPrice: 0,
    });
  });

  it("a check's market and scan asks pool into one pair of their median, the counts naming the rows used per table", () => {
    const out = vanishPairs(
      [marketRow(10), marketRow(20), marketRow(5, '[1]')],
      [scan({ askAmount: 1, askCurrency: 'divine' }), scan({ askAmount: 60 })],
    );
    expect(out.pairs.map((p) => [p.checkId, p.source, p.arm, p.truth])).toEqual([
      [1, 'vanish', 'rules-v1', 40],
    ]);
    expect(out.counts).toEqual({
      modVectorMismatch: 1,
      unconverted: 0,
      noPrice: 0,
      market: 2,
      scan: 2,
      scanUnpaired: 0,
    });
  });

  it('a scan row whose check has another mod vector still pairs, one with no check counts scanUnpaired, one in exalted or with no ask unconverted', () => {
    const out = vanishPairs(
      [],
      [
        scan({ check: check({ id: 7, modVector: '[{"id":"x","text":"x","min":1}]' }) }),
        scan({ check: null }),
        scan({ askCurrency: 'exalted' }),
        scan({ askAmount: null, askCurrency: null }),
      ],
    );
    expect(out.pairs.map((p) => [p.checkId, p.truth])).toEqual([[7, 50]]);
    expect(out.counts).toEqual({
      modVectorMismatch: 0,
      unconverted: 2,
      noPrice: 0,
      market: 0,
      scan: 1,
      scanUnpaired: 1,
    });
  });
});
