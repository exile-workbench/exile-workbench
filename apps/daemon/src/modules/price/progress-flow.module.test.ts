// @layer module. S21 R7, R13, R14, R15, AC6, AC12, AC13, AC32: the paid ask over the real GameData input, S4 scripted
// (its onCall order is AC9's) and the trade facade faked: the progress frames per ask id, the cached answer's source, the
// provisional never stored, and a progress failure that changes nothing.
import { fileURLToPath } from 'node:url';
import { readFixture } from '@exile-workbench/config/testing';
import {
  CurrencyIdSchema,
  LeagueIdSchema,
  ListingIdSchema,
  parseJson,
  PRICE_RUN_VERSION,
  PriceRunSchema,
  QueryIdSchema,
  type PriceProgress,
  type PriceRun,
  type Trade2Listing,
} from '@exile-workbench/contracts';
import { ensureEe2CoreBundle } from '@exile-workbench/game-data/build';
import type { PricingInput, runPricing } from '@exile-workbench/pricing';
import type { Pricing } from '@exile-workbench/store';
import type { Trade2Client } from '@exile-workbench/trade';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { archivedRates, ninjaWith } from '../../ladder-ask.testing.ts';
import { openGameData } from '../../start/game-data.ts';
import { countingTrade2, health, memoryStore } from './ask-testing.ts';
import { createPaidAsk, type PaidAsk, type PaidAskDeps } from './ask.ts';
import { ownAccountsKey } from './cache-key.ts';

const GAME_DATA_DIR = fileURLToPath(new URL('../../../../../packages/game-data/', import.meta.url));
const BELT = readFixture('packages/game-data/test/fixtures/poe2/tfx/belt-rare.txt');
const RING = readFixture('packages/contracts/fixtures/price/run-ring.json');
const LEAGUE = LeagueIdSchema.parse('Dawn');
const NOW_MS = 1_800_000_000_000;
const A = 'aaaaaaaaaaaaaaaa';
const B = 'bbbbbbbbbbbbbbbb';

const RATES = archivedRates(NOW_MS);

const unused = (): never => {
  throw new Error('not used');
};

const ninjaOf = () => ninjaWith(RATES);

const ringRun = (): PriceRun => {
  const parsed = parseJson(RING, PriceRunSchema, 'PriceRun');
  if (!parsed.ok) {
    throw new Error('run-ring.json does not parse');
  }
  return parsed.value;
};

/** Ten stranger asks of 30 + k exalted, fresh: a page whose provisional is priced. */
const PRICED: readonly Trade2Listing[] = Array.from({ length: 10 }, (_, k) => ({
  id: ListingIdSchema.parse(`p${String(k).padStart(2, '0')}`),
  listing: {
    indexed: new Date(NOW_MS).toISOString(),
    price: { type: '~price', amount: 30 + k, currency: CurrencyIdSchema.parse('exalted') },
    account: { name: `Seller#${String(k)}` },
  },
  item: {},
}));

/** S4 scripted: three searches, each with one fetch whose page goes to onPage, onCall before each command. */
const scriptedS4 = (pages: readonly (readonly Trade2Listing[])[]) => {
  const runs = { n: 0 };
  const run: typeof runPricing = async (_input, ctx, deps) => {
    runs.n += 1;
    for (const [i, page] of pages.entries()) {
      deps.onCall?.({ family: 'search', searchN: i + 1, budget: 5 });
      const searched = await deps.search(`q${String(i + 1)}`, deps.signal);
      const queryId = searched.ok ? searched.value.answer.id : undefined;
      if (queryId === undefined) {
        break;
      }
      deps.onCall?.({ family: 'fetch', searchN: i + 1, budget: 5 });
      await deps.fetch(queryId, [], deps.signal);
      deps.onPage(page);
    }
    return { ok: true, value: { ...ringRun(), runId: ctx.rng(), league: LEAGUE } };
  };
  return { run, runs };
};

/** S3's facade: search n waits `hold(n)` between its admission and its grant, `waitOf(n)` its projected wait. */
const facade = (opts: {
  readonly waitOf: (n: number) => number;
  readonly hold: (n: number, signal: AbortSignal | undefined) => Promise<boolean>;
}): Trade2Client => {
  const searched = { n: 0 };
  return {
    ...countingTrade2().client,
    search: async (input) => {
      searched.n += 1;
      const n = searched.n;
      input.onAdmitted?.(opts.waitOf(n));
      if (!(await opts.hold(n, input.acquireSignal))) {
        return {
          ok: false,
          error: {
            kind: 'transport',
            cause: 'aborted',
            status: null,
            detail: 'withdrawn',
            retryAfterMs: null,
          },
          archived: null,
        };
      }
      input.onGranted?.();
      const answer = { id: QueryIdSchema.parse(`q${String(n)}`), result: [], total: 10 };
      return {
        ok: true,
        value: { answer, body: '{}', archived: null, recordId: null },
        archived: null,
      };
    },
    fetch: async (input) => {
      input.onAdmitted?.(0);
      input.onGranted?.();
      return Promise.resolve({
        ok: true,
        value: {
          listings: [],
          missing: [],
          unasked: [],
          complete: true,
          error: null,
          warnings: [],
          archived: [],
        },
        archived: null,
      });
    },
  };
};

const free = async (): Promise<boolean> => Promise.resolve(true);

type World = {
  readonly deps: PaidAskDeps;
  readonly frames: PriceProgress[];
  readonly warned: string[];
};

const worldOf = (opts: {
  readonly pricing: Pick<Pricing, 'recordAsk' | 'cachedAnswer'>;
  readonly trade2: Trade2Client;
  readonly runPricing: typeof runPricing;
  readonly publish?: (data: PriceProgress) => void;
}): World => {
  const frames: PriceProgress[] = [];
  const warned: string[] = [];
  const deps: PaidAskDeps = {
    recordAsk: opts.pricing.recordAsk,
    cachedAnswer: opts.pricing.cachedAnswer,
    nowMs: () => NOW_MS,
    health: health({ writable: true, nowMs: NOW_MS }),
    tierTable: () => null,
    pseudoTables: () => null,
    ninja: ninjaOf(),
    trade2: opts.trade2,
    bankStatus: () => null,
    ownAccounts: () => [],
    clock: { sleep: async () => Promise.resolve(), runId: () => 'c'.repeat(32) },
    signal: new AbortController().signal,
    runPricing: opts.runPricing,
    info: () => undefined,
    progress: {
      publish:
        opts.publish ??
        ((data) => {
          frames.push(data);
        }),
      warn: (_fields, msg) => {
        warned.push(msg);
      },
    },
  };
  return { deps, frames, warned };
};

const line = (f: PriceProgress): string =>
  `${f.phase} ${String(f.search?.n)} of ${String(f.search?.of)}${
    f.wait === null ? '' : ` wait ${f.wait.family} ${String(f.wait.ms)}`
  }${f.provisional === null ? '' : ' +provisional'}`;

describe('paid ask progress', () => {
  let input: PricingInput | null = null;
  let rung0Hash = '';

  beforeAll(async () => {
    const bundleUrl = await ensureEe2CoreBundle();
    const gameData = await openGameData({ dir: GAME_DATA_DIR, bundleUrl }, () => undefined);
    if (!gameData.ok) {
      throw new Error(gameData.error);
    }
    const built = gameData.value.buildInput({
      itemText: BELT,
      unidUnique: null,
      league: LEAGUE,
      trade: { collapse: 'app', currency: null, listed: null },
    });
    if (!built.ok || built.value.kind !== 'input') {
      throw new Error('the rare belt builds no input');
    }
    input = built.value.input;
    rung0Hash = built.value.rung0Hash;
  }, 120_000);

  const ask = (over: Partial<PaidAsk> = {}): PaidAsk => {
    if (input === null) {
      throw new Error('no input');
    }
    return {
      itemText: BELT,
      league: LEAGUE,
      unit: 'exalted',
      refresh: true,
      input,
      rung0Hash,
      gone: new AbortController().signal,
      ...over,
    };
  };

  describe('price progress', () => {
    it('a three-search run on a fake clock publishes exactly nine frames, searching 1, fetching 1, fetching 1 with the provisional, searching 2, the 32000 ms search wait, the cleared wait, fetching 2, searching 3 and fetching 3 of 5, under the ask id, a joiner gets the snapshot at once under its own id, and nothing follows the answer', async () => {
      const gate: { open: () => void } = { open: () => undefined };
      const opened = new Promise<boolean>((resolve) => {
        gate.open = () => {
          resolve(true);
        };
      });
      const s4 = scriptedS4([PRICED, [], []]);
      const world = worldOf({
        pricing: memoryStore({ readFails: false, nowMs: NOW_MS }).pricing,
        trade2: facade({
          waitOf: (n) => (n === 2 ? 32_000 : 0),
          hold: async (n) => (n === 2 ? opened : free()),
        }),
        runPricing: s4.run,
      });
      const paid = createPaidAsk(world.deps);

      const first = paid(ask({ askId: A }));
      await vi.waitFor(() => {
        expect(world.frames.filter((f) => f.ask === A)).toHaveLength(5);
      });
      // Search 2 waits at the bank: a second caller of the same item joins the running flight.
      const second = paid(ask({ askId: B }));
      await vi.waitFor(() => {
        expect(world.frames.filter((f) => f.ask === B)).toHaveLength(1);
      });
      gate.open();
      const answers = await Promise.all([first, second]);
      const published = world.frames.length;
      await Promise.resolve();

      const ofA = world.frames.filter((f) => f.ask === A);
      expect(ofA.map(line)).toEqual([
        'searching 1 of 5',
        'fetching 1 of 5',
        'fetching 1 of 5 +provisional',
        'searching 2 of 5 +provisional',
        'searching 2 of 5 wait search 32000 +provisional',
        'searching 2 of 5 +provisional',
        'fetching 2 of 5 +provisional',
        'searching 3 of 5 +provisional',
        'fetching 3 of 5 +provisional',
      ]);
      const ofB = world.frames.filter((f) => f.ask === B);
      // The joiner's first frame is the snapshot it joined, then every change after it.
      expect(ofB.map((f) => ({ ...f, ask: A }))).toEqual(ofA.slice(4));
      expect(ofA[2]?.provisional?.price).toBeTypeOf('number');
      expect(answers.map((a) => a.ok)).toEqual([true, true]);
      expect(s4.runs.n).toBe(1);
      expect(world.frames).toHaveLength(published);
    });
  });

  describe('provisional never stored', () => {
    it('a completed run writes one run row and no row holds the provisional, and a hang-up after the provisional publishes nothing more, writes hung_up client-gone, leaves no cache hit and the re-ask runs S4 again', async () => {
      const store = memoryStore({ readFails: false, nowMs: NOW_MS });
      const s4 = scriptedS4([PRICED, [], []]);
      const done = worldOf({
        pricing: store.pricing,
        trade2: facade({ waitOf: () => 0, hold: free }),
        runPricing: s4.run,
      });
      await createPaidAsk(done.deps)(ask({ askId: A }));
      const provisional = JSON.stringify(done.frames[2]?.provisional);
      expect(provisional).toContain('"price"');
      expect(store.rows.map((row) => row.kind)).toEqual(['run']);
      expect(store.rows.some((row) => (row.answer ?? '').includes(provisional))).toBe(false);

      const left = memoryStore({ readFails: false, nowMs: NOW_MS });
      const again = scriptedS4([PRICED, [], []]);
      const hold = async (n: number, signal: AbortSignal | undefined): Promise<boolean> =>
        n === 2
          ? new Promise<boolean>((resolve) => {
              signal?.addEventListener('abort', () => {
                resolve(false);
              });
            })
          : free();
      const gone = worldOf({
        pricing: left.pricing,
        trade2: facade({ waitOf: () => 0, hold }),
        runPricing: again.run,
      });
      const paid = createPaidAsk(gone.deps);
      const hangUp = new AbortController();
      const asked = paid(ask({ askId: A, gone: hangUp.signal }));
      await vi.waitFor(() => {
        expect(gone.frames).toHaveLength(4);
      });
      hangUp.abort();
      expect(await asked).toEqual({ ok: false, error: 'hung-up' });
      await vi.waitFor(() => {
        expect(left.rows.map((row) => [row.kind, row.refusal])).toEqual([
          ['hung_up', 'client-gone'],
        ]);
      });
      expect(gone.frames).toHaveLength(4);
      const query = { league: LEAGUE, rung0Hash, windowMs: 172_800_000, rulesV: 1 };
      expect(left.pricing.cachedAnswer({ ...query, ownKey: ownAccountsKey([]) })).toEqual({
        ok: true,
        value: null,
      });
      const reAsk = await paid(ask({ refresh: false }));
      expect(again.runs.n).toBe(2);
      expect(reAsk.ok && reAsk.value.cached).toBe(false);
    });
  });

  describe('cached source', () => {
    it('the newer held quick answer, then its committed row, then a lone market-watch row answer cachedFrom quick, quick and market-watch', async () => {
      // S5's hits in turn (AC6's store side, R7, is the store's queries and memory-hits tests): held, committed, lone.
      const hit = ({ origin, fromMemory }: { origin: string; fromMemory: boolean }) => ({
        rowId: 7,
        ts: NOW_MS - 120_000,
        answer: RING,
        answerV: PRICE_RUN_VERSION,
        status: 'ok' as const,
        fromMemory,
        origin,
      });
      const hits = [
        hit({ origin: 'quick', fromMemory: true }),
        hit({ origin: 'quick', fromMemory: false }),
        hit({ origin: 'market-watch', fromMemory: false }),
      ];
      const store = memoryStore({ readFails: false, nowMs: NOW_MS });
      const world = worldOf({
        pricing: {
          recordAsk: store.pricing.recordAsk,
          cachedAnswer: () => ({ ok: true, value: hits.shift() ?? null }),
        },
        trade2: countingTrade2().client,
        runPricing: unused,
      });
      const paid = createPaidAsk(world.deps);

      const answers = [
        await paid(ask({ refresh: false })),
        await paid(ask({ refresh: false })),
        await paid(ask({ refresh: false })),
      ];

      expect(answers.map((a) => (a.ok ? [a.value.cached, a.value.cachedFrom] : a))).toEqual([
        [true, 'quick'],
        [true, 'quick'],
        [true, 'market-watch'],
      ]);
      expect(world.frames).toEqual([]);
    });
  });

  describe('progress failure', () => {
    it('a telemetry that throws on every frame leaves the answer and its row equal to the ask without an id and logs price.progress-failed once', async () => {
      const quiet = memoryStore({ readFails: false, nowMs: NOW_MS });
      const plain = worldOf({
        pricing: quiet.pricing,
        trade2: facade({ waitOf: (n) => (n === 2 ? 5000 : 0), hold: free }),
        runPricing: scriptedS4([PRICED, [], []]).run,
      });
      const plainAnswer = await createPaidAsk(plain.deps)(ask());

      const broken = memoryStore({ readFails: false, nowMs: NOW_MS });
      const throwing = worldOf({
        pricing: broken.pricing,
        trade2: facade({ waitOf: (n) => (n === 2 ? 5000 : 0), hold: free }),
        runPricing: scriptedS4([PRICED, [], []]).run,
        publish: () => {
          throw new Error('module price published price.progress over 16384 bytes');
        },
      });
      const brokenAnswer = await createPaidAsk(throwing.deps)(ask({ askId: A }));

      expect(brokenAnswer).toEqual(plainAnswer);
      expect(broken.rows).toEqual(quiet.rows);
      expect(throwing.warned).toEqual(['price.progress-failed']);
      expect(plain.warned).toEqual([]);
    });
  });
});
