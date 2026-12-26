// @layer unit. S8 Task 5 (R13, AC14): the spike guard over the 6 newest earlier rows' price tables.
import {
  NinjaPriceTableSchema,
  type NinjaExchangeType,
  type NinjaPriceTable,
} from '@exile-workbench/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { applySpikeGuard } from './spike-guard.ts';

type Lines = NinjaPriceTable['lines'];

const DIVINE_CHAOS = 10.67;
const NAME = 'Omen of Light';
const TYPE: NinjaExchangeType = 'Ritual';

// R11's derivation, in its order: chaos = divines * divineChaos.
const chaosOf = (divines: number, divineChaos: number): number => divines * divineChaos;

const line = (divines: number, type: NinjaExchangeType = TYPE): Lines[string] => ({
  type,
  divines,
  chaos: chaosOf(divines, DIVINE_CHAOS),
  thin: false,
});

// Parsed through the schema: the history rows are tables a stored row could hold.
const table = (lines: Lines): NinjaPriceTable =>
  NinjaPriceTableSchema.parse({
    v: 1,
    divineChaos: DIVINE_CHAOS,
    exaltedPerDivine: 761.1,
    exaltedChaos: DIVINE_CHAOS / 761.1,
    byTradeId: { chaos: 1, divine: DIVINE_CHAOS, exalted: DIVINE_CHAOS / 761.1 },
    lines,
    readTypes: ['Currency', TYPE],
    currencySha256: 'a'.repeat(64),
  });

const rowAt = (divines: number): NinjaPriceTable => table({ [NAME]: line(divines) });
const rowWithout = (): NinjaPriceTable => table({ 'Omen of Dark': line(1) });

describe('spike guard', () => {
  it('31 divines over [3, 3, 3] is stored at 3 with spike, 30 is not, fewer than 3 points, an unreadable earlier row, the 6 newest rows only, and divine and exalted never guarded', () => {
    const three = [rowAt(3), rowAt(3), rowAt(3)];

    // 31 over [3, 3, 3]: stored at the dearest with spike, chaos from the dearest.
    const guarded = applySpikeGuard({ [NAME]: line(31) }, three, DIVINE_CHAOS)[NAME];
    expect(guarded?.divines).toBe(3);
    expect(guarded?.chaos).toBe(chaosOf(3, DIVINE_CHAOS));
    // chaos is dearest * divineChaos, never the downloaded chaos rescaled (53 at 10.3 tells them apart).
    const at53 = { type: TYPE, divines: 53, chaos: chaosOf(53, 10.3), thin: false };
    expect(applySpikeGuard({ [NAME]: at53 }, three, 10.3)[NAME]?.chaos).toBe(chaosOf(3, 10.3));
    expect(guarded?.spike).toEqual({ raw: 31, dearest: 3 });
    expect(guarded?.type).toBe(TYPE);
    expect(guarded?.thin).toBe(false);

    // Exactly 10x is not a spike (strictly greater).
    expect(applySpikeGuard({ [NAME]: line(30) }, three, DIVINE_CHAOS)[NAME]).toEqual(line(30));

    // [3, 3] plus 4 rows without the line: 2 points, left as downloaded.
    const twoAndFour = [rowAt(3), rowAt(3), rowWithout(), rowWithout(), rowWithout(), rowWithout()];
    expect(applySpikeGuard({ [NAME]: line(31) }, twoAndFour, DIVINE_CHAOS)[NAME]).toEqual(line(31));

    // 3 points and one unreadable row: the 3 points are used.
    const guardedPastNull = applySpikeGuard({ [NAME]: line(31) }, [null, ...three], DIVINE_CHAOS)[
      NAME
    ];
    expect(guardedPastNull?.spike).toEqual({ raw: 31, dearest: 3 });
    expect(guardedPastNull?.divines).toBe(3);

    // [3, 3] and one unreadable row: 2 points, not guarded.
    expect(
      applySpikeGuard({ [NAME]: line(31) }, [rowAt(3), null, rowAt(3)], DIVINE_CHAOS)[NAME],
    ).toEqual(line(31));

    // Only the 6 newest earlier rows: a 7th row's point never counts.
    const sixThenThree = [
      rowAt(3),
      rowAt(3),
      rowWithout(),
      rowWithout(),
      rowWithout(),
      rowWithout(),
      rowAt(3),
    ];
    expect(applySpikeGuard({ [NAME]: line(31) }, sixThenThree, DIVINE_CHAOS)[NAME]).toEqual(
      line(31),
    );

    // divine and exalted (and chaos) are never guarded, even over a spiking history.
    const core: Lines = {
      'Divine Orb': line(1, 'Currency'),
      'Exalted Orb': line(31, 'Currency'),
      'Chaos Orb': line(31, 'Currency'),
    };
    const coreHistory = Array.from({ length: 3 }, () =>
      table({
        'Divine Orb': line(0.01, 'Currency'),
        'Exalted Orb': line(0.001, 'Currency'),
        'Chaos Orb': line(0.001, 'Currency'),
      }),
    );
    expect(applySpikeGuard(core, coreHistory, DIVINE_CHAOS)).toEqual(core);
  });

  it('a history point is the earlier spike.raw when present, of the same type and name, and the dearest point wins', () => {
    const rawRow = table({ [NAME]: { ...line(3), spike: { raw: 31, dearest: 3 } } });
    // History holds the earlier raw 31, so 31 now passes (AC40's second pass).
    expect(
      applySpikeGuard({ [NAME]: line(31) }, [rawRow, rowAt(3), rowAt(3)], DIVINE_CHAOS)[NAME],
    ).toEqual(line(31));
    // A same-name line of another type gives no point.
    const otherType = table({ [NAME]: line(3, 'Runes') });
    expect(
      applySpikeGuard({ [NAME]: line(31) }, [otherType, rowAt(3), rowAt(3)], DIVINE_CHAOS)[NAME],
    ).toEqual(line(31));
    // The dearest of [1, 2, 3] is 3: 31 > 30 is guarded at 3.
    expect(
      applySpikeGuard({ [NAME]: line(31) }, [rowAt(1), rowAt(3), rowAt(2)], DIVINE_CHAOS)[NAME]
        ?.spike,
    ).toEqual({ raw: 31, dearest: 3 });
  });

  it('keeps line order and every unguarded line unchanged', () => {
    const lines: Lines = {
      'Rune A': line(2, 'Runes'),
      [NAME]: line(31),
      'Rune B': line(5, 'Runes'),
    };
    const out = applySpikeGuard(lines, [rowAt(3), rowAt(3), rowAt(3)], DIVINE_CHAOS);
    expect(Object.keys(out)).toEqual(['Rune A', NAME, 'Rune B']);
    expect(out['Rune A']).toBe(lines['Rune A']);
    expect(out['Rune B']).toBe(lines['Rune B']);
  });

  it('property: a guarded line is stored at the dearest of at least 3 points and only past 10x', () => {
    const price = fc.double({ min: 0.001, max: 1000, noNaN: true });
    fc.assert(
      fc.property(fc.array(price, { maxLength: 8 }), price, (points, now) => {
        const history = points.map((p) => rowAt(p));
        const out = applySpikeGuard({ [NAME]: line(now) }, history, DIVINE_CHAOS)[NAME];
        const read = points.slice(0, 6);
        const dearest = Math.max(...read);
        if (read.length >= 3 && now > 10 * dearest) {
          expect(out?.divines).toBe(dearest);
          expect(out?.spike).toEqual({ raw: now, dearest });
        } else {
          expect(out).toEqual(line(now));
        }
      }),
    );
  });
});
