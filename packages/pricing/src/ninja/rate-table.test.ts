// @layer unit. S8 Task 7 (R17, AC19): the rate table of a ready view, null for a missing one.
import {
  CurrencyIdSchema,
  LeagueIdSchema,
  NinjaPriceTableSchema,
  type CurrencyId,
} from '@exile-workbench/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { rateTableOf } from './rate-table.ts';
import type { NinjaView } from './types.ts';

const SHA = 'a'.repeat(64);
const FROM = { source: 'archived', downloadedMs: 1000, bodySha256: SHA, overviewId: 7 } as const;
// The spec's numbers compared with === (toBe).
const DIVINE_CHAOS = 10.67;
const EXALTED_CHAOS = 0.014019182761792143;
const ALCH_CHAOS = 0.05514256;

const readyView = (): NinjaView => ({
  kind: 'ready',
  league: LeagueIdSchema.parse('Rise of the Abyssal'),
  table: NinjaPriceTableSchema.parse({
    v: 1,
    divineChaos: DIVINE_CHAOS,
    exaltedPerDivine: 761.1,
    exaltedChaos: EXALTED_CHAOS,
    byTradeId: { alch: ALCH_CHAOS, chaos: 1, divine: DIVINE_CHAOS, exalted: EXALTED_CHAOS },
    lines: {},
    readTypes: ['Currency'],
    currencySha256: SHA,
  }),
  from: FROM,
  ageMs: 0,
  refreshDue: false,
  missingTypes: [],
});

// Every string a CurrencyId admits (S4 hands nothing else), with the priced ids and an inherited name mixed in.
const anyId = (): fc.Arbitrary<CurrencyId> =>
  fc
    .oneof(
      fc.stringMatching(/^[a-z0-9-]{1,64}$/),
      fc.constantFrom('chaos', 'divine', 'exalted', 'alch', 'regal', 'constructor'),
    )
    .map((s) => CurrencyIdSchema.parse(s));

describe('rate table', () => {
  it('fast-check any string answers null or a finite number above 0 and chaos answers 1', () => {
    const rates = rateTableOf(readyView());
    expect(rates).not.toBeNull();
    if (rates === null) {
      return;
    }
    expect(rates.from).toBe(FROM);
    expect(rates.rateOf(CurrencyIdSchema.parse('chaos'))).toBe(1);
    expect(rates.rateOf(CurrencyIdSchema.parse('divine'))).toBe(DIVINE_CHAOS);
    expect(rates.rateOf(CurrencyIdSchema.parse('exalted'))).toBe(EXALTED_CHAOS);
    expect(rates.rateOf(CurrencyIdSchema.parse('alch'))).toBe(ALCH_CHAOS);
    expect(rates.rateOf(CurrencyIdSchema.parse('regal'))).toBeNull();
    expect(rates.rateOf(CurrencyIdSchema.parse('constructor'))).toBeNull();
    fc.assert(
      fc.property(anyId(), (id) => {
        const rate = rates.rateOf(id);
        expect(rate === null || (Number.isFinite(rate) && rate > 0)).toBe(true);
      }),
    );
  });

  it('a missing view has no rate table', () => {
    const missing: NinjaView = {
      kind: 'missing',
      league: null,
      reason: 'no-league',
      fill: 'idle',
      fillWaitMs: null,
      storeReason: null,
    };
    expect(rateTableOf(missing)).toBeNull();
  });
});
