// @layer unit. S37 AC15 (R7a, 10.12.2026): a price ask that misses rates reads the live exchange at once at its own priority,
// one read per league however many asks miss, waits for it within its own cancel, and a league with no offers spends at
// most one ask-triggered read per CLICK_READ_FLOOR_MS.
import {
  LeagueIdSchema,
  Trade2ExchangeAnswerSchema,
  type LeagueId,
  type Priority,
} from '@exile-workbench/contracts';
import type { HeldExchange } from '@exile-workbench/pricing';
import type { Trade2Client } from '@exile-workbench/trade';
import { describe, expect, it } from 'vitest';
import { refreshExchange } from './exchange-refresh.ts';
import {
  CLICK_READ_FLOOR_MS,
  CYCLE_SPACING_MS,
  createRatesFallback,
  type FallbackDeps,
} from './fallback-state.ts';
import type { RatesAsk } from '../../define-module.ts';

const WALL = 1_796_832_000_000;
const SHA = 'e'.repeat(64);
const LEAGUE_A = LeagueIdSchema.parse('Dawn of the Hunt');
const LEAGUE_B = LeagueIdSchema.parse('HC Dawn of the Hunt');

const goodExchange = (league: string, downloadedMs: number): HeldExchange => ({
  kind: 'read',
  league,
  downloadedMs,
  bodySha256: SHA,
  exaltedPerDivine: { rate: 40, kept: 6 },
  chaosPerExalted: { rate: 0.25, kept: 7 },
});

type Read = {
  readonly league: LeagueId;
  readonly priority: Priority;
  readonly signal: AbortSignal;
  readonly answer: (held: HeldExchange) => void;
};

type Rig = {
  readonly deps: FallbackDeps;
  readonly reads: Read[];
  readonly clock: { mono: number; wall: number };
  ninjaReady: boolean;
};

/** The exchange answers only when the test says so: a read in flight stays open across the asks. */
const rigOf = (): Rig => {
  const reads: Read[] = [];
  const clock = { mono: 1_000_000, wall: WALL };
  const rig: Rig = {
    reads,
    clock,
    ninjaReady: false,
    deps: {
      notBeforeMs: () => null,
      league: () => LEAGUE_A,
      ninjaHasTable: () => rig.ninjaReady,
      digestCycle: null,
      exchange: async (league, call) =>
        new Promise<HeldExchange>((resolve) => {
          reads.push({ league, priority: call.priority, signal: call.signal, answer: resolve });
        }),
      wallMs: () => clock.wall,
      monoMs: () => clock.mono,
      exchangeAt: {
        read: () => WALL - 10 * CYCLE_SPACING_MS,
        write: async () => Promise.resolve('written' as const),
      },
      signal: new AbortController().signal,
    },
  };
  return rig;
};

/** The overlay's paid run of a PoE2 league, as the price module hands it over. */
const askOf = (league: LeagueId): RatesAsk => ({ league, input: { game: 'poe2' } });

const live = (): AbortSignal => new AbortController().signal;

/** Lets the durable write and the read's start settle. */
const settle = async (): Promise<void> => {
  for (let i = 0; i < 5; i += 1) {
    await Promise.resolve();
  }
};

const sourceOf = (rates: ReturnType<ReturnType<typeof createRatesFallback>['ratesOf']>) =>
  rates.ok ? rates.table.from.source : rates.exchangeWhy;

describe('the ask-triggered exchange read (S37 R7a)', () => {
  // S16 A16: an exchange read held from before the league epoch serves nothing: the ask reads fresh, as on a first miss.
  it('A16: a fresh-looking read from before the league epoch is not served; the ask reads again and is priced with the new read', async () => {
    const rig = rigOf();
    const epoch: { ms: number | null } = { ms: null };
    const fallback = createRatesFallback({ ...rig.deps, notBeforeMs: () => epoch.ms });
    const first = fallback.ratesNow(askOf(LEAGUE_A), live());
    await settle();
    rig.reads[0]?.answer(goodExchange(LEAGUE_A, WALL));
    await first;
    expect(sourceOf(fallback.ratesOf(LEAGUE_A))).toBe('trade-exchange');

    epoch.ms = WALL + 1;
    rig.clock.wall = WALL + 60_000;
    rig.clock.mono += CLICK_READ_FLOOR_MS;
    expect(sourceOf(fallback.ratesOf(LEAGUE_A))).toBe(
      'the last read is from before the league list changed',
    );
    const again = fallback.ratesNow(askOf(LEAGUE_A), live());
    await settle();
    expect(rig.reads).toHaveLength(2);
    rig.reads[1]?.answer(goodExchange(LEAGUE_A, WALL + 60_000));
    await again;
    expect(sourceOf(fallback.ratesOf(LEAGUE_A))).toBe('trade-exchange');
  });

  it('a miss reads the exchange at once at the click priority and the ask is priced with the fresh rates', async () => {
    const rig = rigOf();
    const fallback = createRatesFallback(rig.deps);
    const asked = fallback.ratesNow(askOf(LEAGUE_A), live());
    await settle();
    expect(rig.reads.map((r) => [r.league, r.priority])).toEqual([[LEAGUE_A, 'click']]);
    rig.reads[0]?.answer(goodExchange(LEAGUE_A, WALL));
    await asked;
    expect(sourceOf(fallback.ratesOf(LEAGUE_A))).toBe('trade-exchange');
  });

  it("an agent ask reads at the agent's priority, never above it", async () => {
    const rig = rigOf();
    const fallback = createRatesFallback(rig.deps);
    const asked = fallback.ratesNow({ ...askOf(LEAGUE_A), agent: { priority: 'agent' } }, live());
    await settle();
    expect(rig.reads.map((r) => r.priority)).toEqual(['agent']);
    rig.reads[0]?.answer(goodExchange(LEAGUE_A, WALL));
    await asked;
  });

  it('5 concurrent misses of one league make one read, and all 5 are priced by it', async () => {
    const rig = rigOf();
    const fallback = createRatesFallback(rig.deps);
    const asks = [0, 1, 2, 3, 4].map(async () => fallback.ratesNow(askOf(LEAGUE_A), live()));
    await settle();
    expect(rig.reads).toHaveLength(1);
    rig.reads[0]?.answer(goodExchange(LEAGUE_A, WALL));
    await Promise.all(asks);
    expect(rig.reads).toHaveLength(1);
    expect(sourceOf(fallback.ratesOf(LEAGUE_A))).toBe('trade-exchange');
  });

  it('a read the bank refuses answers no-rates with the three reasons, and the next misses send nothing', async () => {
    const rig = rigOf();
    const fallback = createRatesFallback(rig.deps);
    const asked = fallback.ratesNow(askOf(LEAGUE_A), live());
    await settle();
    rig.reads[0]?.answer({ kind: 'failed', league: LEAGUE_A, cause: 'budget' });
    await asked;
    expect(fallback.ratesOf(LEAGUE_A)).toEqual({
      ok: false,
      digestWhy: 'no hour held yet',
      exchangeWhy: 'the last read failed: budget',
    });
    for (let i = 0; i < 10; i += 1) {
      rig.clock.mono += 1000;
      await fallback.ratesNow(askOf(LEAGUE_A), live());
    }
    expect(rig.reads).toHaveLength(1);
  });

  it('a miss under the floor sends no second read and answers from the last outcome; at the floor it reads again', async () => {
    const rig = rigOf();
    const fallback = createRatesFallback(rig.deps);
    const first = fallback.ratesNow(askOf(LEAGUE_A), live());
    await settle();
    rig.reads[0]?.answer({ kind: 'failed', league: LEAGUE_A, cause: 'timeout' });
    await first;
    rig.clock.mono += CLICK_READ_FLOOR_MS - 1;
    await fallback.ratesNow(askOf(LEAGUE_A), live());
    expect(rig.reads).toHaveLength(1);
    expect(sourceOf(fallback.ratesOf(LEAGUE_A))).toBe('the last read failed: timeout');
    rig.clock.mono += 1;
    const again = fallback.ratesNow(askOf(LEAGUE_A), live());
    await settle();
    expect(rig.reads).toHaveLength(2);
    rig.reads[1]?.answer(goodExchange(LEAGUE_A, WALL));
    await again;
    expect(sourceOf(fallback.ratesOf(LEAGUE_A))).toBe('trade-exchange');
  });

  it('fewer than 5 good offers answers no-rates naming the count (the 5-offer rule is untouched)', async () => {
    const rig = rigOf();
    const answer = (pay: number) =>
      Trade2ExchangeAnswerSchema.parse({
        id: 'Q1',
        result: Object.fromEntries(
          [0, 1, 2, 3].map((i) => [
            `e${String(i)}`,
            {
              id: `e${String(i)}`,
              item: null,
              listing: {
                offers: [
                  {
                    exchange: { currency: pay === 40 ? 'exalted' : 'chaos', amount: pay },
                    item: {
                      currency: pay === 40 ? 'divine' : 'exalted',
                      amount: 1,
                      stock: 20,
                      id: `i${String(i)}`,
                    },
                  },
                ],
              },
            },
          ]),
        ),
      });
    let sent = 0;
    const client: Pick<Trade2Client, 'exchange'> = {
      exchange: async () => {
        sent += 1;
        return Promise.resolve({
          ok: true,
          value: { answer: answer(sent === 1 ? 40 : 0.25), archived: null, recordId: null },
          archived: null,
        });
      },
    };
    const fallback = createRatesFallback({
      ...rig.deps,
      exchange: async (league, call) =>
        refreshExchange(client, { league, wallMs: () => WALL, ...call }),
    });
    await fallback.ratesNow(askOf(LEAGUE_A), live());
    expect(sent).toBe(2);
    expect(sourceOf(fallback.ratesOf(LEAGUE_A))).toBe('4 usable offers, 5 needed');
  });

  it("an ask's cancel ends its own wait but not the shared read, which still prices the other ask", async () => {
    const rig = rigOf();
    const fallback = createRatesFallback(rig.deps);
    const left = new AbortController();
    let leftDone = false;
    const leaving = fallback.ratesNow(askOf(LEAGUE_A), left.signal).then(() => {
      leftDone = true;
    });
    const staying = fallback.ratesNow(askOf(LEAGUE_A), live());
    await settle();
    left.abort();
    await leaving;
    expect(leftDone).toBe(true);
    expect(rig.reads[0]?.signal.aborted).toBe(false);
    rig.reads[0]?.answer(goodExchange(LEAGUE_A, WALL));
    await staying;
    expect(rig.reads).toHaveLength(1);
    expect(sourceOf(fallback.ratesOf(LEAGUE_A))).toBe('trade-exchange');
  });

  it("league A's read never serves league B: B reads on its own and each league keeps its own table", async () => {
    const rig = rigOf();
    const fallback = createRatesFallback(rig.deps);
    const a = fallback.ratesNow(askOf(LEAGUE_A), live());
    const b = fallback.ratesNow(askOf(LEAGUE_B), live());
    await settle();
    expect(rig.reads.map((r) => r.league)).toEqual([LEAGUE_A, LEAGUE_B]);
    rig.reads[0]?.answer(goodExchange(LEAGUE_A, WALL));
    await a;
    expect(sourceOf(fallback.ratesOf(LEAGUE_B))).toBe('not read yet');
    rig.reads[1]?.answer(goodExchange(LEAGUE_B, WALL));
    await b;
    expect(sourceOf(fallback.ratesOf(LEAGUE_A))).toBe('trade-exchange');
    expect(sourceOf(fallback.ratesOf(LEAGUE_B))).toBe('trade-exchange');
  });

  it('sends nothing for a PoE1 ask, while poe.ninja has a table, or while the exchange still serves', async () => {
    const rig = rigOf();
    const fallback = createRatesFallback(rig.deps);
    await fallback.ratesNow({ ...askOf(LEAGUE_A), input: { game: 'poe1' } }, live());
    rig.ninjaReady = true;
    await fallback.ratesNow(askOf(LEAGUE_A), live());
    expect(rig.reads).toHaveLength(0);
    rig.ninjaReady = false;
    const asked = fallback.ratesNow(askOf(LEAGUE_A), live());
    await settle();
    rig.reads[0]?.answer(goodExchange(LEAGUE_A, WALL));
    await asked;
    rig.clock.mono += CLICK_READ_FLOOR_MS;
    await fallback.ratesNow(askOf(LEAGUE_A), live());
    expect(rig.reads).toHaveLength(1);
  });

  it('review W5: a click after a failed agent-priority read reads again at once at click; a click joins an agent read in flight', async () => {
    const rig = rigOf();
    const fallback = createRatesFallback(rig.deps);
    const agent = { ...askOf(LEAGUE_A), agent: { priority: 'agent' } } as const;
    const first = fallback.ratesNow(agent, live());
    const joined = fallback.ratesNow(askOf(LEAGUE_A), live());
    await settle();
    expect(rig.reads.map((r) => r.priority)).toEqual(['agent']);
    rig.reads[0]?.answer({ kind: 'failed', league: LEAGUE_A, cause: 'wait-bound' });
    await Promise.all([first, joined]);
    rig.clock.mono += 1000;
    await fallback.ratesNow(agent, live());
    expect(rig.reads).toHaveLength(1);
    const clicked = fallback.ratesNow(askOf(LEAGUE_A), live());
    await settle();
    expect(rig.reads.map((r) => r.priority)).toEqual(['agent', 'click']);
    rig.reads[1]?.answer(goodExchange(LEAGUE_A, WALL));
    await clicked;
    expect(sourceOf(fallback.ratesOf(LEAGUE_A))).toBe('trade-exchange');
  });

  it('review W6: a durable write that throws answers no-rates naming it, never rejects, and the next ask past the floor reads', async () => {
    const rig = rigOf();
    let throws = true;
    const fallback = createRatesFallback({
      ...rig.deps,
      exchangeAt: {
        ...rig.deps.exchangeAt,
        write: async () =>
          throws ? Promise.reject(new Error('disk gone')) : Promise.resolve('written' as const),
      },
    });
    await fallback.ratesNow(askOf(LEAGUE_A), live());
    expect(rig.reads).toHaveLength(0);
    expect(sourceOf(fallback.ratesOf(LEAGUE_A))).toBe('the last read failed: Error: disk gone');
    throws = false;
    rig.clock.mono += CLICK_READ_FLOOR_MS;
    const again = fallback.ratesNow(askOf(LEAGUE_A), live());
    await settle();
    expect(rig.reads).toHaveLength(1);
    rig.reads[0]?.answer(goodExchange(LEAGUE_A, WALL));
    await again;
    expect(sourceOf(fallback.ratesOf(LEAGUE_A))).toBe('trade-exchange');
  });

  it("P1 (review W2): an ask arriving while the tick's read is in flight joins it and is priced by it", async () => {
    const rig = rigOf();
    const fallback = createRatesFallback(rig.deps);
    fallback.ratesOf(LEAGUE_A);
    const ticking = fallback.tick(live());
    await settle();
    expect(rig.reads.map((r) => r.priority)).toEqual(['background']);
    let done = false;
    const asked = fallback.ratesNow(askOf(LEAGUE_A), live()).then(() => {
      done = true;
    });
    await settle();
    expect(done).toBe(false);
    rig.reads[0]?.answer(goodExchange(LEAGUE_A, WALL));
    await asked;
    await ticking;
    expect(rig.reads).toHaveLength(1);
    expect(sourceOf(fallback.ratesOf(LEAGUE_A))).toBe('trade-exchange');
  });

  it("P2 (review W2): an ask arriving during the tick's durable write sends no second read", async () => {
    const rig = rigOf();
    let written = (): void => undefined;
    const fallback = createRatesFallback({
      ...rig.deps,
      exchangeAt: {
        ...rig.deps.exchangeAt,
        write: async () =>
          new Promise<'written'>((resolve) => {
            written = () => {
              resolve('written');
            };
          }),
      },
    });
    fallback.ratesOf(LEAGUE_A);
    const ticking = fallback.tick(live());
    await settle();
    const asked = fallback.ratesNow(askOf(LEAGUE_A), live());
    await settle();
    written();
    await settle();
    expect(rig.reads.map((r) => r.priority)).toEqual(['background']);
    rig.reads[0]?.answer(goodExchange(LEAGUE_A, WALL));
    await Promise.all([asked, ticking]);
    expect(rig.reads).toHaveLength(1);
    expect(sourceOf(fallback.ratesOf(LEAGUE_A))).toBe('trade-exchange');
  });

  it('the background tick spends nothing right after an ask-triggered read (its 600000 ms floor holds)', async () => {
    const rig = rigOf();
    const fallback = createRatesFallback(rig.deps);
    const asked = fallback.ratesNow(askOf(LEAGUE_A), live());
    await settle();
    rig.reads[0]?.answer({ kind: 'failed', league: LEAGUE_A, cause: 'budget' });
    await asked;
    rig.clock.mono += 60_000;
    fallback.ratesOf(LEAGUE_A);
    await fallback.tick(new AbortController().signal);
    expect(rig.reads).toHaveLength(1);
  });
});
