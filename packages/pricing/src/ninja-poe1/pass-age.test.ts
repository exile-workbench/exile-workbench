// @layer unit. S23 AC24 (R29, ADR-0011): an old PoE1 pass still answers with its age in a warning; no pass refuses a
// ladder input no-rates and an exchange input with no poe.ninja pass for the league yet.
import { LeagueIdSchema } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { poe1PassAge } from './pass-age.ts';
import { priceExchangePoe1 } from './price-exchange.ts';

const NOW_MS = 1_800_000_000_000;
const CTX = { nowMs: NOW_MS, league: LeagueIdSchema.parse('Mercenaries') } as const;

describe('PoE1 pass age', () => {
  it('a pass 86400001 ms old answers with the old-market warning and its age', () => {
    const age = poe1PassAge(NOW_MS - 86_400_001, CTX);
    expect(age).toEqual({
      kind: 'pass',
      ageMs: 86_400_001,
      warnings: [
        "Old prices: poe.ninja's prices for Mercenaries are 24 hours old and may have moved since.",
      ],
    });
  });

  it('a pass exactly 86400000 ms old carries no warning', () => {
    const age = poe1PassAge(NOW_MS - 86_400_000, CTX);
    expect(age.kind === 'pass' ? age.warnings : null).toEqual([]);
  });

  it('no pass refuses a ladder input no-rates and an exchange input no poe.ninja pass for the league yet', () => {
    const age = poe1PassAge(null, CTX);
    const record = { refName: 'Orb of Alchemy', tradeTag: null, stackSize: 10 };
    const exchange = priceExchangePoe1(record, null, CTX);
    expect(age.kind === 'none' ? age.ladder.reason : null).toBe('no-rates');
    expect(exchange.ok ? null : exchange.error.text).toBe('no poe.ninja pass for Mercenaries yet');
  });
});
