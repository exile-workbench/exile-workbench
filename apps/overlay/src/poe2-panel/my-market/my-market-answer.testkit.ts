// The daemon's three answers the My Market widget reads, shaped as packages/contracts/fixtures/market-watch/my-market.json and fixtures/sell/my-market-items.json: a filled shop with every verdict, long names and a listing with no run yet. For the component test and the built overlay's e2e.
import {
  MyMarketAnswerSchema,
  MyMarketItemsAnswerSchema,
  type MyMarketAnswer,
} from '@exile-workbench/contracts';

const LEAGUE = 'Rise of the Abyssal';
/** 23.12.2026 18:05 UTC. */
const NOW = 1_798_049_100_000;
const HOUR = 3_600_000;

type Seed = {
  readonly name: string;
  readonly sub?: string;
  readonly ask: number;
  readonly unit?: 'exalted' | 'divine';
  readonly band?: readonly [number, number];
  /** The band's low when absent, as an older answer has it. */
  readonly price?: number;
  readonly action: 'silent' | 'thin' | 'overpriced' | 'underpriced' | 'unsold' | 'ok';
  readonly reason?: string;
  readonly hours: number;
  readonly sold?: boolean;
};

const SHOP = [
  {
    name: 'Honour Solace of the Everlasting Dawn',
    sub: 'Runemastered Expert Fortress Tower Shield',
    ask: 1250,
    band: [640, 900],
    action: 'overpriced',
    hours: 50,
  },
  {
    name: 'Grim Bite',
    sub: 'Ultimate Leather',
    ask: 9,
    band: [3, 5],
    action: 'overpriced',
    hours: 30,
  },
  {
    name: 'Rune Loop',
    sub: 'Sapphire Ring',
    ask: 2,
    band: [6, 8.4],
    action: 'underpriced',
    hours: 5,
  },
  {
    name: 'Foe Cry',
    sub: 'Attuned Wand',
    ask: 3,
    unit: 'divine',
    band: [2.6, 3.4],
    action: 'ok',
    hours: 12,
  },
  {
    name: 'Dusk Knuckle',
    sub: 'Stitched Gloves',
    ask: 40,
    band: [35, 55],
    price: 22,
    action: 'ok',
    hours: 26,
  },
  { name: 'Kraken Whorl', sub: 'Dualstring Bow', ask: 15, band: [15, 15], action: 'ok', hours: 3 },
  {
    name: 'Loath Beads',
    sub: 'Stellar Amulet',
    ask: 60,
    band: [20, 90],
    action: 'thin',
    reason: 'too few comparables: 3 listed',
    hours: 70,
  },
  {
    name: 'Behemoth Hold, Bearer of the Unyielding Oath',
    sub: 'Vaal Cuirass',
    ask: 5,
    action: 'thin',
    reason: 'too few comparables: 1 listed',
    hours: 9,
  },
  {
    name: 'Storm Song',
    sub: 'Ashen Staff',
    ask: 12,
    band: [12, 20],
    action: 'unsold',
    reason: 'listed 9 d with no sale',
    hours: 216,
  },
  { name: 'Waystone (Tier 15)', ask: 1, action: 'silent', reason: 'not priced yet', hours: 1 },
  {
    name: 'Sorrow Veil',
    sub: 'Hooded Mask',
    ask: 7,
    action: 'silent',
    reason: 'not priced yet',
    hours: 2,
  },
  {
    name: 'Wrath Finger',
    sub: 'Prismatic Ring',
    ask: 4,
    unit: 'divine',
    band: [3, 4],
    action: 'ok',
    hours: 40,
    sold: true,
  },
] as const satisfies readonly Seed[];

const idOf = (at: number): string => String(at + 1).padStart(64, 'a');

const rowOf = (seed: Seed, at: number): MyMarketAnswer['rows'][number] => {
  const currency = seed.unit ?? 'exalted';
  const isPriced = seed.action !== 'silent';
  const [low, high] = seed.band ?? [0, 0];
  const dueInHours = Math.max(0, 48 - seed.hours);
  const [row] = MyMarketAnswerSchema.parse({
    ok: true,
    league: LEAGUE,
    rows: [
      {
        listingId: idOf(at),
        firstSeenMs: NOW - seed.hours * HOUR,
        ask: { amount: seed.ask, currency, priceType: '~price' },
        band: seed.band === undefined ? null : { price: seed.price ?? low, low, high, currency },
        status: isPriced ? 'ok' : null,
        checkTs: isPriced ? NOW - HOUR : null,
        comparablesN: isPriced ? 14 : null,
        verdict: {
          action: seed.action,
          reason: seed.reason ?? '',
          target: seed.band === undefined ? null : { amount: seed.price ?? low, currency },
        },
        nextCut: {
          listedHours: seed.hours,
          dueInHours,
          due: dueInHours === 0,
          target: seed.ask * 0.9,
        },
        deferredUntil: null,
        priced: isPriced ? 'replay' : 'never',
        sold: seed.sold === true ? { at: NOW - HOUR, amount: seed.ask, currency } : null,
      },
    ],
  }).rows;
  if (row === undefined) {
    throw new Error('the seed made no row');
  }
  return row;
};

/** GET /my-market of the filled shop. */
export const shopAnswer = (): MyMarketAnswer => ({
  ...emptyAnswer(),
  rows: SHOP.map(rowOf),
});

/** GET /my-market of a shop with nothing listed. */
export const emptyAnswer = (): MyMarketAnswer =>
  MyMarketAnswerSchema.parse({ ok: true, league: LEAGUE, rows: [] });

/** GET /hub/data/my-market/items of the filled shop. */
export const shopItems = (): unknown =>
  MyMarketItemsAnswerSchema.parse({
    ok: true,
    league: LEAGUE,
    items: SHOP.map((seed: Seed, at) => ({
      listingId: idOf(at),
      item: { label: seed.name, sub: seed.sub ?? null, mods: [] },
    })),
  });

const workerOf = (name: string): unknown => ({
  name,
  game: 'poe2',
  enabled: true,
  lastTick: null,
  nextTick: null,
  lastOutcome: null,
  consecutiveFailures: 0,
  standDownUntilMs: null,
  degraded: false,
  kind: 'in-process',
  progress: null,
});

/** GET /status with the PoE2 league set (`''` = none) and the two watches on, but those named in `off`. */
// duplicate-ok: the extension's and the Hub's status literals are test files of other apps, which no app may import.
export const statusAnswer = ({
  poe2League = LEAGUE,
  off = [],
}: {
  readonly poe2League?: string;
  readonly off?: readonly ('shop-watch-poe2' | 'market-watch-poe2')[];
} = {}): unknown => ({
  ok: true,
  version: '0.1.0',
  revision: '1638d16',
  protocol: 1,
  uptimeMs: 360_000,
  ready: true,
  config: { port: 17860, poe2League, accountName: '' },
  session: true,
  store: null,
  modules: [],
  workers: (['shop-watch-poe2', 'market-watch-poe2'] as const)
    .filter((name) => !off.includes(name))
    .map(workerOf),
  ninja: null,
  liquidity: null,
  budget: null,
  paused: null,
  game: { running: null, reportedAtMs: null },
  contracts: { violations: {} },
});
