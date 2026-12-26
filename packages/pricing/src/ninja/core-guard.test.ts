// @layer unit. S17 R11, AC12: the core-rate guard, chaos and exalted per divine, each against the 6 newest earlier rows.
import {
  NinjaPriceTableSchema,
  type CoreGuard,
  type NinjaPriceTable,
} from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { guardCoreRates } from './core-guard.ts';

/** An earlier row's table, only its rates read by the guard. */
const row = (
  divineChaos: number,
  exaltedPerDivine: number,
  core?: { readonly chaos?: CoreGuard; readonly exalted?: CoreGuard },
): NinjaPriceTable =>
  NinjaPriceTableSchema.parse({
    v: 2,
    divineChaos,
    exaltedPerDivine,
    exaltedChaos: divineChaos / exaltedPerDivine,
    byTradeId: { chaos: 1, divine: divineChaos, exalted: divineChaos / exaltedPerDivine },
    lines: {},
    readTypes: ['Currency'],
    currencySha256: 'e'.repeat(64),
    uniques: {},
    ...(core === undefined ? {} : { core }),
  });

const HISTORY = [row(10.67, 761.1), row(10.5, 760), row(10.6, 762)] as const;

describe('guardCoreRates', () => {
  it('chaos 107 over 10.67, 10.5 and 10.6 is stored at 10.67 with raw 107, 106.7 is not guarded, 1.04 is stored at 10.5, 2 readable rows and an unreadable one guard nothing, exalted is guarded alone', () => {
    expect(guardCoreRates({ divineChaos: 107, exaltedPerDivine: 761, history: HISTORY })).toEqual({
      divineChaos: 10.67,
      exaltedPerDivine: 761,
      core: { chaos: { raw: 107, bound: 10.67 } },
    });
    expect(guardCoreRates({ divineChaos: 106.7, exaltedPerDivine: 761, history: HISTORY })).toEqual(
      { divineChaos: 106.7, exaltedPerDivine: 761 },
    );
    expect(guardCoreRates({ divineChaos: 1.04, exaltedPerDivine: 761, history: HISTORY })).toEqual({
      divineChaos: 10.5,
      exaltedPerDivine: 761,
      core: { chaos: { raw: 1.04, bound: 10.5 } },
    });
    // 10.5 / 10 = 1.05 exactly is not below the bound.
    expect(
      guardCoreRates({ divineChaos: 1.05, exaltedPerDivine: 761, history: HISTORY }).core,
    ).toBeUndefined();
    expect(
      guardCoreRates({
        divineChaos: 107,
        exaltedPerDivine: 761,
        history: [HISTORY[0], null, HISTORY[1]],
      }),
    ).toEqual({ divineChaos: 107, exaltedPerDivine: 761 });

    expect(guardCoreRates({ divineChaos: 10.6, exaltedPerDivine: 7700, history: HISTORY })).toEqual(
      {
        divineChaos: 10.6,
        exaltedPerDivine: 762,
        core: { exalted: { raw: 7700, bound: 762 } },
      },
    );
  });

  it('a point is an earlier row raw when it was guarded, and only the 6 newest rows count', () => {
    const guarded = row(10.67, 761.1, { chaos: { raw: 107, bound: 10.67 } });
    // The next pass at raw 107: its points hold the earlier raw, so it is stored as downloaded (one pass only).
    expect(
      guardCoreRates({
        divineChaos: 107,
        exaltedPerDivine: 761,
        history: [guarded, ...HISTORY],
      }),
    ).toEqual({ divineChaos: 107, exaltedPerDivine: 761 });
    const old = [
      row(10, 700),
      row(10, 700),
      row(10, 700),
      row(10, 700),
      row(10, 700),
      row(10, 700),
    ];
    // A 7th row at 200 is past the 6 newest: 107 is guarded against the six rows at 10.
    expect(
      guardCoreRates({
        divineChaos: 107,
        exaltedPerDivine: 700,
        history: [...old, row(200, 700)],
      }).core,
    ).toEqual({ chaos: { raw: 107, bound: 10 } });
  });
});
