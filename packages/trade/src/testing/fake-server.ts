// A fake GGG trade server for scenario tests: counts every request per published window and answers its rate-limit headers.
import type { Family } from '@exile-workbench/contracts';
import type { MonotonicClock } from '../bank/types.ts';

/** Uniform in [0, 1). */
export type Rng = () => number;

// mulberry32: a small seeded generator, enough for a reproducible schedule.
export const createRng = (seed: number): Rng => {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

/** One published `hits:period:timeout` row of a rule, seconds as on the wire. */
type TierRow = {
  readonly rule: string;
  readonly max: number;
  readonly periodS: number;
  readonly timeoutS: number;
};

export type Tier = { readonly family: Family; readonly rows: readonly TierRow[] };

type ServerAnswer = {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
};

type WindowPeak = TierRow & { readonly family: Family; readonly peak: number };

export type FakeServer = {
  /** Sends one request: the up-leg, the count at arrival, the answer, the down-leg, each leg 30 to 200 ms. */
  send: (family: Family) => Promise<ServerAnswer>;
  /** The highest count each window reached. */
  peaks: () => readonly WindowPeak[];
  /** How many requests were answered 429. */
  tooMany: () => number;
  requests: () => number;
};

const LEG_MIN_MS = 30;
const LEG_SPAN_MS = 170;

// One published window as the server keeps it: a sliding count of every request and its restriction.
class WindowCounter {
  readonly family: Family;
  readonly row: TierRow;
  readonly #hits: number[] = [];
  #peak = 0;
  #restrictedUntil = 0;

  constructor(family: Family, row: TierRow) {
    this.family = family;
    this.row = row;
  }

  /** Counts a request arriving at `nowMs`. Going over max starts a restriction of the row's timeout. */
  hit(nowMs: number): void {
    const restricted = this.#restrictedUntil > nowMs;
    this.#hits.push(nowMs);
    const count = this.count(nowMs);
    this.#peak = Math.max(this.#peak, count);
    if (!restricted && count > this.row.max) {
      this.#restrictedUntil = nowMs + this.row.timeoutS * 1000;
    }
  }

  count(nowMs: number): number {
    const from = nowMs - this.row.periodS * 1000;
    this.#hits.splice(0, this.#hits.filter((h) => h <= from).length);
    return this.#hits.length;
  }

  restrictLeftS(nowMs: number): number {
    return Math.max(0, Math.ceil((this.#restrictedUntil - nowMs) / 1000));
  }

  peak(): number {
    return this.#peak;
  }
}

const triple = (a: number, b: number, c: number): string =>
  `${String(a)}:${String(b)}:${String(c)}`;

const headersOf = (counters: readonly WindowCounter[], nowMs: number): Record<string, string> => {
  const rules = [...new Set(counters.map((c) => c.row.rule))];
  const headers: Record<string, string> = { 'X-Rate-Limit-Rules': rules.join(',') };
  for (const rule of rules) {
    const own = counters.filter((c) => c.row.rule === rule);
    headers[`X-Rate-Limit-${rule}`] = own
      .map((c) => triple(c.row.max, c.row.periodS, c.row.timeoutS))
      .join(',');
    headers[`X-Rate-Limit-${rule}-State`] = own
      .map((c) => triple(c.count(nowMs), c.row.periodS, c.restrictLeftS(nowMs)))
      .join(',');
  }
  return headers;
};

// Every request counts on every window of its family; a live restriction answers 429 with its Retry-After.
const arrive = (counters: readonly WindowCounter[], nowMs: number): ServerAnswer => {
  for (const c of counters) {
    c.hit(nowMs);
  }
  const retryAfterS = Math.max(0, ...counters.map((c) => c.restrictLeftS(nowMs)));
  const headers = headersOf(counters, nowMs);
  return retryAfterS > 0
    ? { status: 429, headers: { ...headers, 'Retry-After': String(retryAfterS) } }
    : { status: 200, headers };
};

export const createFakeServer = (
  tiers: readonly Tier[],
  clock: MonotonicClock,
  rng: Rng,
): FakeServer => {
  const counters = tiers.flatMap((tier) =>
    tier.rows.map((row) => new WindowCounter(tier.family, row)),
  );
  let tooMany = 0;
  let requests = 0;
  const leg = async (): Promise<void> =>
    new Promise<void>((resolve) => {
      clock.setTimer(LEG_MIN_MS + Math.floor(rng() * LEG_SPAN_MS), resolve);
    });

  return {
    send: async (family) => {
      const own = counters.filter((c) => c.family === family);
      if (own.length === 0) {
        throw new Error(`fake server: no tier for family ${family}`);
      }
      await leg();
      requests += 1;
      const answer = arrive(own, clock.now());
      if (answer.status === 429) {
        tooMany += 1;
      }
      await leg();
      return answer;
    },
    peaks: () => counters.map((c) => ({ ...c.row, family: c.family, peak: c.peak() })),
    tooMany: () => tooMany,
    requests: () => requests,
  };
};
