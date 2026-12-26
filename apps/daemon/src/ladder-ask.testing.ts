// Test doubles of a price check's parts: a store's health, a rate table, the ninja module's ninja peer with no pass, and a ladder input as game data hands it.
import type { Game, LeagueId, StoreHealth } from '@exile-workbench/contracts';
import type { PricingInput, RateTable } from '@exile-workbench/pricing';
import type { Peers } from './define-module.ts';

const unused = (): never => {
  throw new Error('not used');
};

/** The store's health: writable and idle where `over` says nothing else. */
export const storeHealth = (over: Partial<StoreHealth> = {}): StoreHealth => ({
  writable: true,
  lastWriteError: null,
  queued: 0,
  rejected: 0,
  refusedOps: 0,
  tornTails: 0,
  unreadableLines: 0,
  longReads: 0,
  meta: { stored: 0, failed: 0, lastError: null },
  cleanStart: true,
  quickCheck: 'ok',
  path: 'mem-data/state.db',
  bytes: 0,
  reachable: true,
  checkedAtMs: 0,
  error: null,
  ...over,
});

/** An archived table of chaos prices, downloaded a second before `nowMs`. */
export const archivedRates = (
  nowMs: number,
  prices: Readonly<Record<string, number>> = { chaos: 1, divine: 150, exalted: 0.5 },
): RateTable => ({
  rateOf: (currency) => prices[String(currency)] ?? null,
  from: { source: 'archived', downloadedMs: nowMs - 1000, bodySha256: 'f'.repeat(64) },
});

/** The ninja module's peer with rates and no pass: what a PoE2 ladder run reads of it. */
export const ninjaWith = (rates: RateTable | null): NonNullable<Peers['ninja']> => ({
  view: (league) => ({
    kind: 'missing',
    league,
    reason: 'no-pass',
    fill: 'idle',
    fillWaitMs: null,
    storeReason: null,
  }),
  rateTableOf: () => rates,
  priceExchange: unused,
  toAgentRates: unused,
  passAgeMs: () => null,
  uniquesAgeMs: () => null,
});

/** One sendable life line of at least 50. */
export const LIFE_LINE = {
  tradeIds: ['explicit.stat_3299347043'],
  text: '+50 to maximum Life',
  statRef: '+# to maximum Life',
  tag: 'explicit',
  roll: { min: 50, max: null, dp: false, tradeInvert: false, goodness: 0.5 },
  option: null,
  sourceTiers: [1],
  hidden: false,
  disabled: false,
} as const satisfies PricingInput['stats'][number];

const RUBY_RING = { category: 'Ring', itemClass: 'Rings', baseType: 'Ruby Ring' } as const;

type Ladder = {
  readonly game: Game;
  readonly league: LeagueId;
  readonly stats: PricingInput['stats'];
  /** Absent = a Ruby Ring. */
  readonly worn?: {
    readonly category: string;
    readonly itemClass: string;
    readonly baseType: string;
  };
};

/** A rare item on the ladder path, searched by its category and `stats` alone. */
export const ladderInput = ({ game, league, stats, worn = RUBY_RING }: Ladder): PricingInput => ({
  game,
  league,
  mode: 'ladder',
  fallbackWithoutStats: false,
  item: { rarity: 'Rare', ...worn, name: null, stackSize: null },
  filters: {
    searchExact: {
      name: null,
      nameTrade: null,
      baseType: null,
      baseTypeTrade: null,
      category: worn.category,
      disabled: false,
    },
    searchRelaxed: null,
    rarity: 'nonunique',
    itemLevel: null,
    quality: null,
    augmentSockets: null,
    mapTier: null,
    unidentified: { value: false, disabled: false },
    corrupted: { value: false, exact: false },
    mirrored: null,
    fractured: null,
  },
  trade: { collapse: 'api', currency: null, listed: null },
  stats,
  excludeListingIds: [],
  exchange: null,
});
