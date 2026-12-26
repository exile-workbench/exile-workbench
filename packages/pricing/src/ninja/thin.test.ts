// @layer unit. S8 Task 6 (R12, AC13): a line is thin below one unit's price of volume, the three core ids never.
import { readFixture } from '@exile-workbench/config/testing';
import { NinjaExchangeOverviewSchema, parseJson } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { isThinLine, isThinUniqueLine } from './thin.ts';

// AC13's numbers for Essence of Command, as the spec writes them.
const COMMAND_VOLUME = 0.001447;
const COMMAND_PRICE = 0.002893;
const KINDS = 'packages/pricing/src/ninja/fixtures/poe2-exchange-kinds.json';

const essenceOfCommand = () => {
  const kinds = parseJson(
    readFixture(KINDS),
    z.record(z.string(), NinjaExchangeOverviewSchema),
    'kinds',
  );
  if (!kinds.ok) {
    throw new Error('the kinds fixture does not parse');
  }
  const essences = new Map(Object.entries(kinds.value)).get('Essences');
  const id = essences?.items?.find((item) => item.name === 'Essence of Command')?.id;
  return essences?.lines.find((line) => line.id === id);
};

describe('thin', () => {
  it('Essence of Command is thin, a line with no volume is thin, chaos divine and exalted never are', () => {
    const essence = essenceOfCommand();
    expect(essence?.volumePrimaryValue).toBe(COMMAND_VOLUME);
    expect(essence?.primaryValue).toBe(COMMAND_PRICE);
    expect(essence === undefined ? null : isThinLine('Essences', essence)).toBe(true);

    expect(isThinLine('Runes', { id: 'rune', primaryValue: 0.5 })).toBe(true);
    for (const volumePrimaryValue of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(isThinLine('Runes', { id: 'rune', primaryValue: 0.5, volumePrimaryValue })).toBe(true);
    }
    // At one unit's price of volume it is not thin, just below it is.
    expect(isThinLine('Runes', { id: 'rune', primaryValue: 0.5, volumePrimaryValue: 0.5 })).toBe(
      false,
    );
    expect(isThinLine('Runes', { id: 'rune', primaryValue: 0.5, volumePrimaryValue: 0.4999 })).toBe(
      true,
    );

    for (const id of ['chaos', 'divine', 'exalted']) {
      expect(isThinLine('Currency', { id, primaryValue: 1 })).toBe(false);
      expect(isThinLine('Currency', { id, primaryValue: 1, volumePrimaryValue: 0.001 })).toBe(
        false,
      );
    }
    // The core ids are Currency's: the same id in another overview is judged by its volume.
    expect(isThinLine('Runes', { id: 'divine', primaryValue: 1 })).toBe(true);
    expect(isThinLine('Currency', { id: 'alch', primaryValue: 1 })).toBe(true);
  });
});

describe('isThinUniqueLine', () => {
  it('listingCount 9 is thin, 10 and absent are not', () => {
    expect(isThinUniqueLine(9)).toBe(true);
    expect(isThinUniqueLine(0)).toBe(true);
    expect(isThinUniqueLine(10)).toBe(false);
    expect(isThinUniqueLine(472)).toBe(false);
    expect(isThinUniqueLine(null)).toBe(false);
  });
});
