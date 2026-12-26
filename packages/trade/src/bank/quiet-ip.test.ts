// @layer budget. AC59: 6 h of a quiet IP on the trade2 search and fetch tiers through the whole bank, against a server that counts every request.
import type { Family, Priority } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { flush } from '@exile-workbench/config/testing';
import { createBank } from './bank.ts';
import { createBankPersistence } from './bank-persistence.ts';
import { BACKGROUND_SEARCHES_PER_HOUR, BACKGROUND_WINDOW_MS, WAIT_BOUND_MS } from './constants.ts';
import type { TransportIdentity } from './types.ts';
import { createFakeClock, type FakeClock } from '../testing/fake-clock.ts';
import { createFakeLog } from '../testing/fake-log.ts';
import { createFakeServer, createRng, type Rng, type Tier } from '../testing/fake-server.ts';
import { createFakeStore } from '../testing/fake-store.ts';

const SEED = 7;
const RUN_MS = 6 * 3_600_000;
const CLICK_MEAN_GAP_MS = 90_000;
const BACKGROUND_PERIODS_MS = [300_000, 420_000] as const;
const AGENT_BURST_PERIOD_MS = 2_700_000;
const AGENT_BURST_SIZE = 12;
const SLOW_SAVE_SHARE = 0.02;

const OWN: TransportIdentity = { id: 'own', account: 'acc', exit: 'direct' } as const;

// The recorded trade2 tiers, 10.10.2026 (spec Evidence, the trade2 notes).
const TIERS = [
  {
    family: 'search',
    rows: [
      { rule: 'Account', max: 3, periodS: 5, timeoutS: 60 },
      { rule: 'Ip', max: 8, periodS: 10, timeoutS: 60 },
      { rule: 'Ip', max: 15, periodS: 60, timeoutS: 120 },
      { rule: 'Ip', max: 60, periodS: 300, timeoutS: 1800 },
      { rule: 'Ip', max: 600, periodS: 10800, timeoutS: 3600 },
    ],
  },
  {
    family: 'fetch',
    rows: [
      { rule: 'Account', max: 6, periodS: 4, timeoutS: 10 },
      { rule: 'Ip', max: 12, periodS: 4, timeoutS: 60 },
      { rule: 'Ip', max: 16, periodS: 12, timeoutS: 60 },
      { rule: 'Ip', max: 100, periodS: 300, timeoutS: 300 },
      { rule: 'Ip', max: 1000, periodS: 10800, timeoutS: 1800 },
    ],
  },
] as const satisfies readonly Tier[];

type GrantRecord = {
  readonly family: Family;
  readonly priority: Priority;
  readonly waitMs: number;
  readonly atMs: number;
};

// Moves the clock from due timer to due timer, settling the promises each one releases at its instant.
const runUntil = async (clock: FakeClock, targetMs: number): Promise<void> => {
  for (let next = clock.nextDueMs(); next !== null && next <= targetMs; next = clock.nextDueMs()) {
    clock.advance(next - clock.mono.now());
    await flush(50);
  }
  clock.advance(Math.max(0, targetMs - clock.mono.now()));
  await flush(50);
};

// The largest number of grant instants inside any rolling window of `spanMs`.
const maxInRollingWindow = (instants: readonly number[], spanMs: number): number =>
  Math.max(0, ...instants.map((t) => instants.filter((u) => u > t - spanMs && u <= t).length));

const clickStarts = (rng: Rng): readonly number[] => {
  const starts: number[] = [];
  for (let t = -Math.log(1 - rng()) * CLICK_MEAN_GAP_MS; t < RUN_MS;) {
    starts.push(Math.round(t));
    t += -Math.log(1 - rng()) * CLICK_MEAN_GAP_MS;
  }
  return starts;
};

const scenario = async (): Promise<{
  readonly grants: readonly GrantRecord[];
  readonly server: ReturnType<typeof createFakeServer>;
}> => {
  const rng = createRng(SEED);
  const clock = createFakeClock({ wallMs: 1_800_000_000_000 });
  const store = createFakeStore({
    clock,
    behaviour: () => ({ delayMs: rng() < SLOW_SAVE_SHARE ? 1500 : 5 }),
  });
  const log = createFakeLog();
  const bank = await createBank({
    identities: [OWN],
    mono: clock.mono,
    wall: clock.wall,
    log,
    persistence: createBankPersistence({
      store,
      mono: clock.mono,
      wall: clock.wall,
      log,
      identities: [OWN],
    }),
    backgroundEnabled: () => true,
  });
  const server = createFakeServer(TIERS, clock.mono, rng);
  const grants: GrantRecord[] = [];
  const jobs: Promise<void>[] = [];

  // One request: the bank's grant, the send, and the observe of the answer. False when refused.
  const call = async (family: Family, priority: Priority): Promise<boolean> => {
    const askedAt = clock.mono.now();
    const grant = await bank.acquire(
      { identity: OWN.id, family, priority, origin: priority },
      new AbortController().signal,
    );
    if (grant.kind !== 'granted') {
      return false;
    }
    grants.push({ family, priority, waitMs: clock.mono.now() - askedAt, atMs: clock.mono.now() });
    const answer = await server.send(family);
    bank.observe({
      identity: OWN.id,
      family,
      spender: 'own',
      origin: 'test',
      priority: 'click',
      ...answer,
    });
    return true;
  };
  // A search and, when it was granted, one fetch of its first page.
  const rung = async (priority: Priority): Promise<boolean> =>
    (await call('search', priority)) && call('fetch', priority);
  const click = async (rungs: number): Promise<void> => {
    // Each rung waits for the previous one's answer, as the ladder does, and a refusal ends the click.
    for (let r = 0; r < rungs; r += 1) {
      if (!(await rung('click'))) {
        return;
      }
    }
  };
  const at = (ms: number, job: () => Promise<unknown>): void => {
    clock.mono.setTimer(ms, () => {
      jobs.push(job().then(() => undefined));
    });
  };

  for (const start of clickStarts(rng)) {
    const rungs = 1 + Math.floor(rng() * 5);
    at(start, async () => click(rungs));
  }
  for (const period of BACKGROUND_PERIODS_MS) {
    for (let t = period; t < RUN_MS; t += period) {
      at(t, async () => rung('background'));
    }
  }
  for (let t = AGENT_BURST_PERIOD_MS; t < RUN_MS; t += AGENT_BURST_PERIOD_MS) {
    at(t, async () =>
      Promise.all(Array.from({ length: AGENT_BURST_SIZE }, async () => rung('agent'))),
    );
  }

  await runUntil(clock, RUN_MS + 10 * WAIT_BOUND_MS);
  const stopped = bank.stop();
  await runUntil(clock, clock.mono.now() + 10 * WAIT_BOUND_MS);
  await stopped;
  await Promise.all(jobs);
  return { grants, server };
};

describe('quiet ip scenario', () => {
  it('6 h on the trade2 search and fetch tiers with seed 7 never exceed a published max, produce 0 of our 429s, make no click wait over 30000 ms and keep background searches at or under 8 per rolling hour', async () => {
    const { grants, server } = await scenario();

    const over = server.peaks().filter((p) => p.peak > p.max);
    const clickWaits = grants.filter((g) => g.priority === 'click').map((g) => g.waitMs);
    const backgroundSearches = grants
      .filter((g) => g.priority === 'background' && g.family === 'search')
      .map((g) => g.atMs);

    expect(over).toEqual([]);
    expect(server.tooMany()).toBe(0);
    expect(Math.max(...clickWaits)).toBeLessThanOrEqual(WAIT_BOUND_MS);
    expect(maxInRollingWindow(backgroundSearches, BACKGROUND_WINDOW_MS)).toBeLessThanOrEqual(
      BACKGROUND_SEARCHES_PER_HOUR,
    );
    expect(clickWaits.length).toBeGreaterThan(0);
    expect(backgroundSearches.length).toBeGreaterThan(0);
    expect(grants.filter((g) => g.priority === 'agent').length).toBeGreaterThan(0);
    expect(grants.filter((g) => g.family === 'fetch').length).toBeGreaterThan(0);
  });
});
