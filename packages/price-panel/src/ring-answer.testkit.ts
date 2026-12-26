// The one ok answer the block's tests draw, and what a price from the exchange has in its place. Exports RING, EXCHANGED.
// The price window's ring, written out (happy-dom replaces URL, so readFixture cannot read the page fixture).
export const RING = {
  ok: true,
  league: 'Forbidden Rites',
  game: 'poe2',
  status: 'ok',
  price: { amount: 0.56, currency: 'chaos' },
  divine: 0.05,
  rates: { divine: 10.67, exalted: 0.014 },
  ratesFrom: { source: 'archived', downloadedMs: 1791756000000, bodySha256: 'e'.repeat(64) },
  basis: 'anchor',
  band: { low: 0.56, high: 0.56 },
  floor: null,
  comparables: 20,
  queryId: 'search-2',
  rung: 2,
  spend: { searches: 2, fetches: 3 },
  cached: false,
  ageMinutes: 0,
  form: 'itemText',
  warnings: [],
  shown: { unit: 'exalted', price: 40, band: { low: 38, high: 44 }, info: null },
} as const;

/** A price of poe.ninja's exchange: no search, no band. */
export const EXCHANGED = {
  basis: 'exchange',
  band: null,
  comparables: 0,
  queryId: null,
  rung: null,
  spend: { searches: 0, fetches: 0 },
} as const;
