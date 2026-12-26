// @layer unit. S28 R4a: one listing line's roll ranges as the advanced copy writes them (rangedText).
import { describe, expect, it } from 'vitest';
import { readPackage } from './apt-core.testkit.ts';
import { rangedText, unscalable } from './listing-mods.ts';
import { createModTable } from './mod-affixes.ts';

const lineOf = (min: string, max: string) => ({
  description: '',
  mods: [{ magnitudes: [{ min, max }] }],
});

describe('PoE1 listing line ranges', () => {
  it("a negated wording's range reads low to high whichever end the row gives first (a corrupted jewel's `21% reduced Bleed Duration on you`, -25 to -20)", () => {
    const text = '21% reduced Bleed Duration on you';
    const ranged = [
      ['-25', '-20'],
      ['-20', '-25'],
      ['20', '25'],
    ].map(([min = '', max = '']) => rangedText(lineOf(min, max), text, { outside: false }));
    expect(ranged).toEqual(
      [0, 1, 2].map(() => ({ ok: true, value: '21(20-25)% reduced Bleed Duration on you' })),
    );
  });

  it("a rolling line is marked as PoB scales it too (the old corpus's `100(60-120)% increased Implicit Modifier magnitudes — Unscalable Value`)", () => {
    const table = createModTable(readPackage);
    const marks = [
      '100% increased Implicit Modifier magnitudes',
      '100% increased Armour',
      '100% increased Moons',
    ].map((text) => unscalable(lineOf('60', '120'), text, table));
    expect(marks).toEqual([true, false, null]);
  });

  it("a number shown with a minus keeps its range's signs, low end first, as the old corpus's advanced copies write it", () => {
    const copies = [
      ['-39(-45--36)', '-45', '-36'],
      ['-38(-60--30)', '-60', '-30'],
      ['-15(-15--10)', '-15', '-10'],
    ] as const;
    const taken = 'Physical Damage taken from Attack Hits';
    for (const [copied, min, max] of copies) {
      const plain = `${copied.split('(')[0] ?? ''} ${taken}`;
      expect(rangedText(lineOf(min, max), plain, { outside: false })).toEqual({
        ok: true,
        value: `${copied} ${taken}`,
      });
    }
  });
});
