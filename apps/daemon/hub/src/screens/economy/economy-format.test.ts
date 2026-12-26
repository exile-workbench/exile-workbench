// @layer unit. S15c Task 6 (R24, R25, R26, R29; AC32, AC33, AC35, AC38): the Economy screen's labels, hues, amounts and percentages.
import type { EconomyAnswer } from '@exile-workbench/contracts';
import { NINJA_EXCHANGE_TYPES, NINJA_UNIQUE_TYPES } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import {
  capPct,
  categoryHue,
  categoryLabel,
  formatPct,
  formatUnitAmount,
  priceText,
  pctTone,
  POE2_UNITS,
  railOf,
  rateLine,
  THIN_TIP,
  unitChaos,
  type Poe2Unit,
} from './economy-format.ts';

const answer = (divineChaos: number | null, exaltedChaos: number | null): EconomyAnswer => ({
  ok: true,
  league: null,
  state: divineChaos === null ? 'no-pass' : 'ready',
  pass: divineChaos === null ? null : { id: 1, ts: 1, downloadedMs: 1 },
  divineChaos,
  exaltedChaos,
  categories: [],
  matched: 0,
  rows: [],
});

describe('economy rail', () => {
  it('Currency 3/1 and Runes 5/0 read All 7, Runes 5, Currency 3, and UniqueWeapons, Currency, LineageSupportGems and Verisium map to blue, cyan, slate and the neutral token with no pink, violet or purple token in the table', () => {
    expect(
      railOf([
        { category: 'Currency', lines: 3, thin: 1 },
        { category: 'Runes', lines: 5, thin: 0 },
      ]),
    ).toEqual([
      { category: 'all', lines: 7 },
      { category: 'Runes', lines: 5 },
      { category: 'Currency', lines: 3 },
    ]);
    expect(
      ['UniqueWeapons', 'Currency', 'LineageSupportGems', 'Verisium'].map(categoryHue),
    ).toEqual(['var(--w-cat-blue)', 'var(--w-cat-cyan)', 'var(--w-cat-slate)', 'var(--w-text-2)']);
    const every = [...NINJA_EXCHANGE_TYPES, ...NINJA_UNIQUE_TYPES, 'NewBlock'].map(categoryHue);
    expect(every.filter((h) => /pink|violet|purple/u.test(h))).toEqual([]);
    expect(categoryLabel('UncutGems')).toBe('Uncut gems');
    expect(categoryLabel('UniqueSanctumRelics')).toBe('Unique sanctum relics');
    expect(categoryLabel('BrandNewBlock')).toBe('Brand new block');
    expect(categoryLabel('all')).toBe('All');
  });
});

describe('economy amount', () => {
  it('0.5c at divine 200 prints 0.0025 div, 1234c prints 1,234 c, 45c at exalted 0.5 prints 90 ex, 3.25c prints 3.25 c and a missing rate answers null', () => {
    expect(formatUnitAmount(0.5, 200, 'div')).toBe('0.0025 div');
    expect(formatUnitAmount(1234, 1, 'c')).toBe('1,234 c');
    expect(formatUnitAmount(45, 0.5, 'ex')).toBe('90 ex');
    expect(formatUnitAmount(3.25, 1, 'c')).toBe('3.25 c');
    expect(formatUnitAmount(12.34, 1, 'c')).toBe('12.3 c');
    expect(formatUnitAmount(3.25, null, 'c')).toBeNull();
    expect([0.5, 400, 246_800, 2.5, 0].map((chaos) => priceText(chaos, 200, 'div'))).toEqual([
      '<0.01 div',
      '2 div',
      '1,234 div',
      '0.01 div',
      '0 div',
    ]);
    expect(unitChaos('div', answer(200, 0.5))).toBe(200);
    expect(unitChaos('ex', answer(200, 0.5))).toBe(0.5);
    expect(unitChaos('c', answer(200, 0.5))).toBe(1);
    expect(unitChaos('ex', answer(null, null))).toBeNull();
    const units: readonly Poe2Unit[] = POE2_UNITS;
    expect(units).toEqual(['div', 'ex', 'c']);
    expect(THIN_TIP).toBe(
      'poe.ninja saw too few listings or trades to trust this price, so the All view leaves it out',
    );
  });
});

describe('economy rate line', () => {
  it('divine 200 and exalted 0.5 read 1 div = 200 c or 400 ex', () => {
    expect(rateLine(answer(200, 0.5))).toBe('1 div = 200 c or 400 ex');
    expect(rateLine(answer(null, null))).toBeNull();
  });
});

describe('economy percentage', () => {
  it('1234.5 prints over 999 % with tip +1,234.5 %, -2 prints −2 % in danger ink, 3.25 prints +3.3 %, 0 is muted and none is the missing mark', () => {
    expect(formatPct(1234.5)).toBe('over 999 %');
    expect(capPct(1234.5)).toBe('+1,234.5 %');
    expect(formatPct(-1500)).toBe('under −999 %');
    expect(formatPct(-2)).toBe('−2 %');
    expect(pctTone(-2)).toBe('danger');
    expect(capPct(-2)).toBeNull();
    expect(formatPct(3.25)).toBe('+3.3 %');
    expect(pctTone(3.25)).toBe('pos');
    expect(formatPct(0)).toBe('0 %');
    expect(formatPct(null)).toBe('—');
    expect(pctTone(0)).toBe('muted');
    expect(pctTone(null)).toBe('muted');
  });
});
