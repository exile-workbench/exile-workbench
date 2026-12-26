// Test kit of the gems' prices (S39 R26): the daemon's answer of a gem at a price, in the members of 25.12.2026: gemAnswer. Test code only.

/** 200 chaos to the divine, two exalted to the chaos. */
export const gemAnswer = (chaos: number) =>
  ({
    ...{ ok: true, league: 'Conquerors of Wraeclast', game: 'poe2', form: 'itemText' },
    ...{ status: 'ok', price: { amount: chaos, currency: 'chaos' }, divine: chaos / 200 },
    rates: { divine: 200, exalted: 0.5 },
    ratesFrom: { source: 'archived', downloadedMs: 1_798_204_475_624, bodySha256: 'e'.repeat(64) },
    ...{ basis: 'band', band: { low: chaos, high: chaos }, floor: null, comparables: 10 },
    ...{ queryId: 'search-1', rung: 1, spend: { searches: 1, fetches: 1 } },
    ...{ cached: false, ageMinutes: 0, warnings: [] },
    shown: { unit: 'exalted', price: chaos * 2, band: null, info: null },
  }) as const;
