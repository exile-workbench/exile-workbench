// @layer unit. The gate a 429 sets (R12): AC20 the tier term and the clamp, AC21 the bare-429 fallback, AC63 two in-flight bare 429s.
import { readFixture } from '@exile-workbench/config/testing';
import { parseJson } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createFakeLog, type FakeLog } from '../testing/fake-log.ts';
import { createFamilyLimiter, type FamilyLimiter } from './family-limiter.ts';
import { parseRateHeaders } from './headers.ts';
import { createIncidentRing } from './incidents.ts';
import { observe, type ObserveOutcome } from './observe.ts';
import { createWindow } from './window.ts';

type Rig = {
  readonly limiter: FamilyLimiter;
  readonly log: FakeLog;
  readonly answer: (
    status: number,
    headers: Readonly<Record<string, string>>,
    nowMs: number,
  ) => ObserveOutcome;
};

const rig = (limiter: FamilyLimiter): Rig => {
  const log = createFakeLog();
  const ring = createIncidentRing();
  const state = { limiterFor: () => limiter, incidentsFor: () => ring, log };
  return {
    limiter,
    log,
    answer: (status, headers, nowMs) =>
      observe(
        state,
        {
          identity: 'id-1',
          family: limiter.family,
          spender: 'own',
          origin: 'test',
          priority: 'click',
          status,
          headers,
        },
        { nowMs, origin: 'own', traceId: 't-1' },
      ),
  };
};

const TiersSchema = z.object({
  tiers: z.array(z.object({ name: z.string(), headers: z.record(z.string(), z.string()) })),
});

const searchTierLimiter = (): FamilyLimiter => {
  const file = parseJson(
    readFixture('packages/trade/src/testing/fixtures/trade2-tiers.json'),
    TiersSchema,
    'trade2 tiers',
  );
  const tier = file.ok ? file.value.tiers.find((t) => t.name === 'search') : undefined;
  const parsed = tier === undefined ? null : parseRateHeaders(tier.headers, 200);
  if (parsed === null) {
    throw new Error('search tier missing from the fixture');
  }
  const limiter = createFamilyLimiter({ family: 'search' });
  limiter.learn(parsed, 0);
  return limiter;
};

const fullAccountWindow = (retryAfter: string): Readonly<Record<string, string>> => ({
  'Retry-After': retryAfter,
  'X-Rate-Limit-Rules': 'Account',
  'X-Rate-Limit-Account': '3:5:60',
  'X-Rate-Limit-Account-State': '3:5:0',
});

describe('gate', () => {
  it('a 429 with Retry-After 30 and a full window of timeout 60 s gates 60000 ms and Retry-After 999999 gates 21600000 ms with appliedMs 21600000 and askedMs 999999000 in the log', () => {
    const first = rig(createFamilyLimiter({ family: 'search' }));

    const tierWins = first.answer(429, fullAccountWindow('30'), 1000);

    expect(tierWins.gated).toEqual({
      identity: 'id-1',
      family: 'search',
      appliedMs: 60000,
      gateUntilMs: 61000,
    });
    expect(first.log.lines.some((l) => l.fields['event'] === 'gate-clamp')).toBe(false);

    const second = rig(createFamilyLimiter({ family: 'search' }));

    const clamped = second.answer(429, fullAccountWindow('999999'), 1000);

    expect(clamped.gated?.appliedMs).toBe(21600000);
    expect(second.limiter.gateUntil).toBe(21601000);
    expect(second.log.lines.filter((l) => l.fields['event'] === 'gate-clamp')).toEqual([
      {
        level: 'warn',
        fields: {
          event: 'gate-clamp',
          identity: 'id-1',
          family: 'search',
          appliedMs: 21600000,
          askedMs: 999999000,
        },
      },
    ]);
  });

  it('a bare 429 with both windows below capacity gates 60000 ms, a second one inside the gate leaves it, one after it ended gates 300000 ms, and on a full cold seed the gate is 5000 ms', () => {
    const { answer, limiter } = rig(
      createFamilyLimiter({
        family: 'search',
        windows: [
          createWindow({ rule: 'Ip', max: 5, periodMs: 10000, timeoutMs: 60000 }),
          createWindow({ rule: 'Ip', max: 30, periodMs: 300000, timeoutMs: 300000 }),
        ],
      }),
    );

    expect(answer(429, {}, 0).gated?.appliedMs).toBe(60000);
    expect(limiter.gateUntil).toBe(60000);

    expect(answer(429, {}, 0).gated?.appliedMs).toBe(60000);
    expect(limiter.gateUntil).toBe(60000);

    expect(answer(429, {}, 60000).gated?.appliedMs).toBe(300000);
    expect(limiter.gateUntil).toBe(360000);

    const cold = rig(createFamilyLimiter({ family: 'search' }));
    cold.limiter.hold();

    expect(cold.answer(429, {}, 0).gated?.appliedMs).toBe(5000);
    expect(cold.limiter.gateUntil).toBe(5000);
  });

  it('two requests granted before a bare 429 both answered by bare 429s at t=10000 gate 60000 ms, not 3600000 ms', () => {
    const { answer, limiter } = rig(searchTierLimiter());
    limiter.settle(limiter.hold(), 0);
    limiter.settle(limiter.hold(), 0);

    const first = answer(429, {}, 10000);
    const second = answer(429, {}, 10000);

    expect(first.gated?.appliedMs).toBe(60000);
    expect(second.gated?.appliedMs).toBe(60000);
    expect(limiter.gateUntil).toBe(70000);
    expect(limiter.strikes).toBe(2);
  });
});
