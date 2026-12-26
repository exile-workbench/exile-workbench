// @layer unit. Pump properties over the fake clock (R16, R17): AC29 the grant-time background ceiling, AC30 I2 and I4 over any sequence of grants, observations and clock steps.
import type { Family, Priority } from '@exile-workbench/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { flush } from '@exile-workbench/config/testing';
import { createFakeClock } from '../testing/fake-clock.ts';
import { createFakeLog } from '../testing/fake-log.ts';
import { createBackgroundCeiling, type BackgroundCeiling } from './background-ceiling.ts';
import {
  BACKGROUND_SEARCHES_PER_HOUR,
  BACKGROUND_WINDOW_MS,
  PASS_RESOLUTION_BOUND_MS,
  WAIT_BOUND_MS,
} from './constants.ts';
import { createFamilyLimiter } from './family-limiter.ts';
import { createIncidentRing, type IncidentRing } from './incidents.ts';
import { observe } from './observe.ts';
import { createPump } from './pump.ts';
import { createRegistry } from './registry.ts';
import type { BankRequest, Grant, MonotonicClock } from './types.ts';
import { createWindow } from './window.ts';

type SteppedClock = {
  readonly mono: MonotonicClock;
  /** Moves the clock by `ms`, stopping at every timer so its promises settle at that instant. */
  readonly advance: (ms: number) => Promise<void>;
};

const steppedClock = (monoMs: number): SteppedClock => {
  const fake = createFakeClock({ monoMs });
  const due = new Set<{ readonly at: number }>();
  const mono: MonotonicClock = {
    now: fake.mono.now,
    setTimer: (ms, fn) => {
      const entry = { at: fake.mono.now() + Math.max(0, ms) };
      due.add(entry);
      const cancel = fake.mono.setTimer(ms, () => {
        due.delete(entry);
        fn();
      });
      return () => {
        due.delete(entry);
        cancel();
      };
    },
  };
  const advance = async (ms: number): Promise<void> => {
    const target = fake.mono.now() + ms;
    for (
      let next = Math.min(...[...due].map((e) => e.at)), steps = 1;
      next <= target;
      next = Math.min(...[...due].map((e) => e.at)), steps += 1
    ) {
      expect(steps, 'a wake re-armed without progress').toBeLessThan(20_000);
      fake.advance(next - fake.mono.now());
      await flush();
    }
    fake.advance(target - fake.mono.now());
    await flush();
  };
  return { mono, advance };
};

/** Per request: the pass instant (the ceiling's record) and the instant its save resolved. */
type Pass = { passAt: number; resolvedAt: number | null };

const scriptedSettle = (clock: SteppedClock, latencies: readonly number[]) => {
  const passes = new Map<BankRequest, Pass>();
  let calls = 0;
  const settle = async (batch: readonly BankRequest[]): Promise<number> => {
    const passAt = clock.mono.now();
    const latency = latencies[calls % Math.max(1, latencies.length)] ?? 5;
    calls += 1;
    const rows = batch.map((req) => {
      const pass: Pass = { passAt, resolvedAt: null };
      passes.set(req, pass);
      return pass;
    });
    return await new Promise<number>((resolve) => {
      clock.mono.setTimer(latency, () => {
        const at = clock.mono.now();
        for (const row of rows) {
          row.resolvedAt = at;
        }
        resolve(at);
      });
    });
  };
  return { settle, passes };
};

type Row = readonly [number, number, number];
type Tier = { readonly account: readonly Row[]; readonly ip: readonly Row[] };

// The recorded trade2 tiers (spec Evidence, the trade2 notes, 10.10.2026): max:period:timeout.
const TIERS = {
  search: {
    account: [[3, 5, 60]],
    ip: [
      [8, 10, 60],
      [15, 60, 120],
      [60, 300, 1800],
      [600, 10800, 3600],
    ],
  },
  fetch: {
    account: [[6, 4, 10]],
    ip: [
      [12, 4, 60],
      [16, 12, 60],
      [100, 300, 300],
      [1000, 10800, 1800],
    ],
  },
  // Not recorded: a wide synthetic tier, so background admissions come fast enough to reach the ceiling (I2).
  wide: {
    account: [],
    ip: [
      [100, 10, 60],
      [1000, 3600, 600],
    ],
  },
} as const satisfies Readonly<Record<string, Tier>>;

const limits = (rows: readonly Row[]): string => rows.map((r) => r.join(':')).join(',');

// `fill` holds per-mille fill levels, one per window in account then ip order; the restriction rides on the first Ip state.
const tierHeaders = (
  tier: Tier,
  answer: { readonly fill: readonly number[]; readonly restrictionSec: number },
): Record<string, string> => {
  const state = (rows: readonly Row[], offset: number, restrictSec: number): string =>
    rows
      .map((r, i) => {
        const used = Math.floor(((answer.fill[offset + i] ?? 0) * r[0]) / 1000);
        return `${String(used)}:${String(r[1])}:${String(i === 0 ? restrictSec : 0)}`;
      })
      .join(',');
  const ip = {
    'X-Rate-Limit-Ip': limits(tier.ip),
    'X-Rate-Limit-Ip-State': state(tier.ip, tier.account.length, answer.restrictionSec),
  };
  return tier.account.length === 0
    ? { 'X-Rate-Limit-Rules': 'Ip', ...ip }
    : {
        'X-Rate-Limit-Rules': 'Account,Ip',
        'X-Rate-Limit-Account': limits(tier.account),
        'X-Rate-Limit-Account-State': state(tier.account, 0, 0),
        ...ip,
      };
};

const IDENTITIES = ['id-a', 'id-b'] as const;
const FAMILIES = ['search', 'fetch'] as const satisfies readonly Family[];

type EnqueueStep = {
  readonly kind: 'enqueue';
  readonly identity: string;
  readonly family: Family;
  readonly priority: Priority;
  readonly count: number;
};

type ObserveStep = {
  readonly kind: 'observe';
  readonly identity: string;
  readonly family: 'search' | 'fetch';
  /** The published tier: the family's recorded one or the wide synthetic one. */
  readonly tier: 'recorded' | 'wide';
  readonly status: 200 | 429;
  readonly headers: boolean;
  readonly retryAfterSec: number;
  readonly restrictionSec: number;
  readonly fill: readonly number[];
};

type Step = EnqueueStep | ObserveStep | { readonly kind: 'advance'; readonly ms: number };

// A headerless answer, a tier with its states, and a Retry-After above 0 on top of either.
const headersFor = (step: ObserveStep): Record<string, string> => {
  const tier = step.tier === 'wide' ? TIERS.wide : TIERS[step.family];
  const headers = step.headers ? tierHeaders(tier, step) : {};
  return step.retryAfterSec > 0
    ? { ...headers, 'Retry-After': String(step.retryAfterSec) }
    : headers;
};

const stepArb: fc.Arbitrary<Step> = fc.oneof(
  {
    weight: 4,
    arbitrary: fc.record({
      kind: fc.constant('enqueue' as const),
      identity: fc.constantFrom(...IDENTITIES),
      family: fc.constantFrom(...FAMILIES),
      priority: fc.constantFrom<Priority>('click', 'agent', 'background', 'background'),
      count: fc.integer({ min: 1, max: 3 }),
    }),
  },
  {
    // Background searches in bursts, so the hourly ceiling is met and refused often enough to prove I2.
    weight: 3,
    arbitrary: fc.record({
      kind: fc.constant('enqueue' as const),
      identity: fc.constantFrom(...IDENTITIES),
      family: fc.constant<Family>('search'),
      priority: fc.constant<Priority>('background'),
      count: fc.integer({ min: 1, max: 4 }),
    }),
  },
  {
    weight: 2,
    arbitrary: fc.record({
      kind: fc.constant('observe' as const),
      identity: fc.constantFrom(...IDENTITIES),
      family: fc.constantFrom(...FAMILIES),
      tier: fc.constantFrom<'recorded' | 'wide'>('recorded', 'wide'),
      status: fc.constantFrom<200 | 429>(200, 200, 429),
      headers: fc.boolean(),
      retryAfterSec: fc.constantFrom(0, 0, 5, 20, 60),
      restrictionSec: fc.constantFrom(0, 0, 0, 30, 120),
      fill: fc.array(fc.integer({ min: 0, max: 1000 }), { minLength: 5, maxLength: 5 }),
    }),
  },
  {
    weight: 4,
    arbitrary: fc.record({
      kind: fc.constant('advance' as const),
      ms: fc.oneof(
        { weight: 6, arbitrary: fc.integer({ min: 0, max: 6000 }) },
        { weight: 3, arbitrary: fc.integer({ min: 0, max: 120000 }) },
        { weight: 1, arbitrary: fc.constant(BACKGROUND_WINDOW_MS) },
      ),
    }),
  },
);

type Outcome = { readonly req: BankRequest; readonly admittedAt: number; readonly grant: Grant };

type Run = {
  readonly outcomes: readonly Outcome[];
  readonly passes: ReadonlyMap<BankRequest, Pass>;
};

const perIdentity = <T>(known: Map<string, T>, identity: string, make: () => T): T => {
  const value = known.get(identity) ?? make();
  known.set(identity, value);
  return value;
};

const runSteps = async (steps: readonly Step[], latencies: readonly number[]): Promise<Run> => {
  const clock = steppedClock(0);
  const registry = createRegistry();
  const ceilings = new Map<string, BackgroundCeiling>();
  const rings = new Map<string, IncidentRing>();
  const { settle, passes } = scriptedSettle(clock, latencies);
  const limiterFor = (identity: string, family: Family) =>
    registry.limiterFor(identity, `acct-${identity}`, family);
  const pump = createPump({
    mono: clock.mono,
    limiterFor,
    ceilingFor: (identity) => perIdentity(ceilings, identity, createBackgroundCeiling),
    settle,
    backgroundEnabled: true,
  });
  const state = {
    limiterFor,
    incidentsFor: (identity: string) => perIdentity(rings, identity, createIncidentRing),
    log: createFakeLog(),
  };
  const outcomes: Outcome[] = [];
  const pending: Promise<void>[] = [];
  const enqueue = (step: EnqueueStep): void => {
    const { identity, family, priority } = step;
    for (let i = 0; i < step.count; i += 1) {
      const req: BankRequest = { identity, family, priority, origin: `o-${String(i)}` };
      const admittedAt = clock.mono.now();
      pending.push(
        pump.enqueue(req, new AbortController().signal).then((grant) => {
          outcomes.push({ req, admittedAt, grant });
        }),
      );
    }
  };
  // The core's path after an answer: evict on a new gate, else run a pass when the windows moved.
  const answer = (step: ObserveStep, traceId: string): void => {
    const seen = observe(
      state,
      {
        identity: step.identity,
        family: step.family,
        spender: 'own',
        origin: 'test',
        priority: 'click',
        status: step.status,
        headers: headersFor(step),
      },
      { nowMs: clock.mono.now(), origin: 'prop', traceId },
    );
    if (seen.gated !== null) {
      pump.onGate(seen.gated);
    } else if (seen.windowsChanged) {
      pump.wake();
    }
  };
  for (const [i, step] of steps.entries()) {
    switch (step.kind) {
      case 'enqueue':
        enqueue(step);
        break;
      case 'observe':
        answer(step, `t-${String(i)}`);
        break;
      case 'advance':
        await clock.advance(step.ms);
        break;
    }
    await flush();
  }
  // Let every queued job reach a grant or a refusal: the longest gate a step can set is 120 s, deadlines are 30 s.
  await clock.advance(10 * WAIT_BOUND_MS);
  pump.stop();
  await flush();
  await Promise.all(pending);
  return { outcomes, passes };
};

describe('pump properties', () => {
  it('10 background searches admitted at one instant with 7 granted that hour grant at most 1 inside the hour', async () => {
    const start = 600000;
    const clock = steppedClock(start);
    // 7 grants earlier this hour, the first at t=0, so the ceiling opens again at t=3600000.
    const ceiling = createBackgroundCeiling([0, 1000, 2000, 3000, 4000, 5000, 6000]);
    // A wide window held full until start + 1000: all 10 are admitted (wait 1000 ms < 1500 ms) and queued.
    const spec = { rule: 'Ip', max: 100, periodMs: 10000, timeoutMs: 60000 } as const;
    const limiter = createFamilyLimiter({
      family: 'search',
      windows: [
        createWindow(
          spec,
          Array.from({ length: 88 }, () => start + 1000),
        ),
      ],
    });
    const { settle, passes } = scriptedSettle(clock, [5]);
    const pump = createPump({
      mono: clock.mono,
      limiterFor: () => limiter,
      ceilingFor: () => ceiling,
      settle,
      backgroundEnabled: true,
    });
    const answers = Array.from({ length: 10 }, async (_, i) => {
      const req: BankRequest = {
        identity: 'id-a',
        family: 'search',
        priority: 'background',
        origin: `bg-${String(i)}`,
      };
      return { req, grant: await pump.enqueue(req, new AbortController().signal) };
    });
    await flush();
    expect(pump.queued('id-a', 'search')).toBe(10);

    await clock.advance(BACKGROUND_WINDOW_MS - start - 1);
    pump.stop();
    const done = await Promise.all(answers);

    const granted = done.filter((a) => a.grant.kind === 'granted');
    expect(granted).toHaveLength(1);
    const first = granted[0];
    expect(first === undefined ? null : passes.get(first.req)?.passAt).toBe(start + 1000);
    expect(done.filter((a) => a.grant.kind === 'refused')).toHaveLength(9);
    for (const a of done) {
      if (a.grant.kind === 'refused') {
        expect(a.grant.reason).toBe('background-ceiling');
        expect(a.grant.retryAfterMs).toBe(BACKGROUND_WINDOW_MS - (start + 1000));
      }
    }
    expect(ceiling.used(BACKGROUND_WINDOW_MS - 1)).toBe(BACKGROUND_SEARCHES_PER_HOUR);
  });

  it('over any sequence of grants, observations and clock steps no identity holds more than 8 background grants in 3600000 ms and no click or agent grant comes more than 30000 ms after admission', async () => {
    const stats = { closedRuns: 0, ceilingRefusals: 0, interactiveGrants: 0 };
    await fc.assert(
      fc.asyncProperty(
        fc.array(stepArb, { minLength: 20, maxLength: 80 }),
        // Save latencies within the R24 bound (500 ms) and past it up to AC62's 3000 ms: whatever the
        // persistence port answers, the pump alone must keep I4 by refusing a pass that resolves late.
        fc.array(
          fc.oneof(
            fc.integer({ min: 5, max: PASS_RESOLUTION_BOUND_MS }),
            fc.integer({ min: PASS_RESOLUTION_BOUND_MS, max: 3000 }),
          ),
          { minLength: 1, maxLength: 8 },
        ),
        async (steps, latencies) => {
          const { outcomes, passes } = await runSteps(steps, latencies);
          const granted = outcomes.filter((o) => o.grant.kind === 'granted');
          stats.ceilingRefusals += outcomes.filter(
            (o) => o.grant.kind === 'refused' && o.grant.reason === 'background-ceiling',
          ).length;
          for (const identity of IDENTITIES) {
            // I2: the ceiling counts at the pass, so any 9 background search passes span a full hour.
            const at = granted
              .filter(
                (o) =>
                  o.req.identity === identity &&
                  o.req.family === 'search' &&
                  o.req.priority === 'background',
              )
              .map((o) => passes.get(o.req)?.passAt ?? Number.NaN)
              .sort((a, b) => a - b);
            if (at.length >= BACKGROUND_SEARCHES_PER_HOUR) {
              stats.closedRuns += 1;
            }
            at.forEach((t, i) => {
              const ninth = at[i + BACKGROUND_SEARCHES_PER_HOUR];
              if (ninth !== undefined) {
                expect(ninth - t).toBeGreaterThanOrEqual(BACKGROUND_WINDOW_MS);
              }
            });
          }
          // I4: a click or agent grant resolves at most 30000 ms after its admission.
          for (const o of granted.filter((g) => g.req.priority !== 'background')) {
            stats.interactiveGrants += 1;
            const resolvedAt = passes.get(o.req)?.resolvedAt ?? Number.NaN;
            expect(resolvedAt - o.admittedAt).toBeLessThanOrEqual(WAIT_BOUND_MS);
          }
        },
      ),
      { seed: 19, numRuns: 100, verbose: fc.VerbosityLevel.Verbose },
    );
    // Positive control: the generator fills the ceiling, the ceiling refuses, and interactive jobs are granted.
    expect(stats.closedRuns).toBeGreaterThan(0);
    expect(stats.ceilingRefusals).toBeGreaterThan(0);
    expect(stats.interactiveGrants).toBeGreaterThan(0);
  });
});
