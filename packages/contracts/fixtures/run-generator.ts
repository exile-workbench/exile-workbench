// A seeded generator of valid PriceRun values (S1 AC14): run-ring with its shared members drawn per status and basis.
// The PRNG is Park-Miller's minimal standard (state * 48271 mod 2^31 - 1), exact in doubles, no dependency, no Math.random.
// Each run is parsed by PriceRunSchema before it is returned: a run that does not parse is a broken generator and throws.
import { readFixture } from '@exile-workbench/config/testing';
import { parseJsonText } from '../src/json.ts';
import { parsePriceRun, type PriceRun } from '../src/price/run.ts';
import { RUN_RING } from './price-run.cases.ts';

const MODULUS = 2147483647;
const MULTIPLIER = 48271;

type Rng = {
  readonly next: () => number;
  readonly int: (min: number, max: number) => number;
  readonly chance: (p: number) => boolean;
  readonly pick: <T>(items: readonly T[]) => T;
};

const createRng = (seed: number): Rng => {
  let state = (Math.abs(Math.trunc(seed)) % (MODULUS - 1)) + 1;
  const next = (): number => {
    state = (state * MULTIPLIER) % MODULUS;
    return (state - 1) / (MODULUS - 1);
  };
  const int = (min: number, max: number): number => min + Math.floor(next() * (max - min + 1));
  return {
    next,
    int,
    chance: (p) => next() < p,
    pick: <T>(items: readonly T[]): T => {
      const item = items[int(0, items.length - 1)];
      if (item === undefined) {
        throw new Error('pick from an empty list');
      }
      return item;
    },
  };
};

type Members = Record<string, unknown>;

const readRing = (): Readonly<Members> => {
  const parsed = parseJsonText(readFixture(RUN_RING));
  if (!parsed.ok || typeof parsed.value !== 'object' || parsed.value === null) {
    throw new Error(`${RUN_RING} is not a JSON object`);
  }
  return { ...parsed.value };
};

const KINDS = ['band', 'anchor', 'exchange', 'insufficient', 'noMarket'] as const;

type Kind = (typeof KINDS)[number];

const hex = (rng: Rng, bytes: number): string =>
  Array.from({ length: bytes }, () => rng.int(0, 255).toString(16).padStart(2, '0')).join('');

const range = (rng: Rng, scale: number): { low: number; high: number } => {
  const low = rng.next() * scale;
  return { low, high: low + rng.next() * scale };
};

type Rates = { readonly divine: number; readonly exalted: number };

type Base = Members & { readonly rates: Rates };

const common = (rng: Rng): Base => {
  const rates = { divine: 1 + rng.next() * 400, exalted: 0.001 + rng.next() * 0.1 };
  const ratesFrom = rng.chance(0.5)
    ? {
        source: 'archived',
        downloadedMs: rng.int(0, 2 ** 41),
        bodySha256: hex(rng, 32),
        overviewId: rng.int(0, 999),
      }
    : { source: 'held', downloadedMs: rng.int(0, 2 ** 41), bodySha256: hex(rng, 32) };
  return {
    runId: hex(rng, 16),
    league: rng.pick(['Forbidden Rites', 'Standard', 'Hardcore Forbidden Rites']),
    rates,
    ratesFrom,
    info: rng.chance(0.3) ? { ...range(rng, 50), reason: 'information only' } : null,
    ...(rng.chance(0.2) ? { unidentified: true } : {}),
  };
};

const searched = (rng: Rng): Members => ({
  comparables: rng.int(1, 200),
  queryId: `search-${String(rng.int(1, 9))}`,
  rung: rng.int(0, 6),
  spend: { searches: rng.int(1, 10), fetches: rng.int(0, 20) },
});

const floorOf = (rng: Rng): Members | null =>
  rng.chance(0.3)
    ? {
        ...range(rng, 20),
        droppedIdentity: ['+#% to Cold Resistance'],
        asks: [
          {
            chaos: rng.next() * 20,
            amount: rng.int(1, 99),
            currency: 'exalted',
            indexed: '2026-10-25T10:00:00Z',
          },
        ],
        ...(rng.chance(0.5) ? { presenceOnly: true } : {}),
      }
    : null;

const priced = (rates: Rates, amount: number): Members => ({
  status: 'ok',
  price: { amount, currency: 'chaos' },
  divine: amount / rates.divine,
});

const KIND_MEMBERS: Readonly<Record<Kind, (rng: Rng, base: Base) => Members>> = {
  band: (rng, base) => {
    const band = range(rng, 100);
    return {
      ...searched(rng),
      ...priced(base.rates, band.low),
      basis: 'band',
      band,
      floor: floorOf(rng),
      warnings: [],
    };
  },
  anchor: (rng, base) => {
    const band = range(rng, 100);
    return {
      ...searched(rng),
      ...priced(base.rates, band.low),
      basis: 'anchor',
      band,
      floor: floorOf(rng),
      warnings: rng.chance(0.5) ? [] : ['anchored'],
    };
  },
  exchange: (rng, base) => ({
    ...priced(base.rates, rng.next() * 50),
    basis: 'exchange',
    band: null,
    floor: null,
    comparables: 0,
    queryId: null,
    rung: null,
    spend: { searches: 0, fetches: 0 },
    queryBody: null,
    warnings: ["priced off poe.ninja's exchange line"],
    ...(rng.chance(0.3) ? { thin: true } : {}),
    ...(rng.chance(0.3) ? { stack: { size: rng.int(1, 40), total: rng.next() * 100 } } : {}),
  }),
  insufficient: (rng) => ({
    ...searched(rng),
    status: 'insufficient_data',
    price: null,
    divine: null,
    basis: null,
    band: null,
    floor: floorOf(rng),
    warnings: ['no fresh asks'],
  }),
  noMarket: (rng) => ({
    status: 'no-market',
    price: null,
    divine: null,
    basis: null,
    band: null,
    floor: null,
    comparables: 0,
    queryId: null,
    rung: null,
    spend: { searches: rng.int(0, 10), fetches: 0 },
    warnings: ['No market: nothing comparable is listed right now.'],
    ...(rng.chance(0.3)
      ? { uniqueCandidates: ['Andvarius', "Ming's Heart"].slice(0, rng.int(1, 2)) }
      : {}),
  }),
} as const;

/** `count` valid runs drawn from `seed`: the same seed gives the same runs. */
export const generateValidRuns = (seed: number, count: number): PriceRun[] => {
  const rng = createRng(seed);
  const ring = readRing();
  return Array.from({ length: count }, (_, index) => {
    const base = { ...ring, ...common(rng) };
    const kind = KINDS[index % KINDS.length] ?? 'band';
    const raw = { ...base, ...KIND_MEMBERS[kind](rng, base) };
    const parsed = parsePriceRun(raw);
    if (!parsed.ok) {
      throw new Error(
        `generated run ${String(index)} (${kind}) does not parse: ${JSON.stringify(parsed.error.issues)}`,
      );
    }
    return parsed.value;
  });
};
