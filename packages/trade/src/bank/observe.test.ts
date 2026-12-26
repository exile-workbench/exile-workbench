// @layer unit. Observe (R12, R13, R20, R27): AC22 strikes and counters, AC23 a restriction on a 200, AC34 resync and status null, AC50 a trade error answer.
import { readFixture } from '@exile-workbench/config/testing';
import { parseJson } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createFakeLog, type FakeLog } from '../testing/fake-log.ts';
import { createFamilyLimiter, type FamilyLimiter } from './family-limiter.ts';
import { createIncidentRing, type IncidentRing } from './incidents.ts';
import { observe, type ObserveOutcome } from './observe.ts';

type Rig = {
  readonly limiter: FamilyLimiter;
  readonly ring: IncidentRing;
  readonly log: FakeLog;
  readonly answer: (
    status: number | null,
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
    ring,
    log,
    answer: (status, headers, nowMs) =>
      observe(
        state,
        { identity: 'id-1', family: limiter.family, spender: 'outside', status, headers },
        { nowMs, origin: 'browser', traceId: 't-9' },
      ),
  };
};

const fetchHeaders = (state: string): Readonly<Record<string, string>> => ({
  'X-Rate-Limit-Rules': 'Account',
  'X-Rate-Limit-Account': '6:4:10',
  'X-Rate-Limit-Account-State': state,
});

const RecordedSchema = z.object({
  status: z.number(),
  body: z.string(),
  headers: z.record(z.string(), z.string()),
});

describe('observe', () => {
  it('patch day: a 200 under a renamed, tighter rule replaces the windows with its used count', () => {
    const { answer, limiter } = rig(createFamilyLimiter({ family: 'search' }));
    const shape = () => limiter.windows.map((w) => [w.rule, w.max, w.periodMs, w.live(4000)]);
    answer(
      200,
      {
        'X-Rate-Limit-Rules': 'Ip',
        'X-Rate-Limit-Ip': '8:10:60,15:60:300',
        'X-Rate-Limit-Ip-State': '1:10:0,1:60:0',
      },
      0,
    );

    const back = answer(
      200,
      {
        'X-Rate-Limit-Rules': 'Ip-Patch',
        'X-Rate-Limit-Ip-Patch': '5:10:120',
        'X-Rate-Limit-Ip-Patch-State': '3:10:0',
      },
      4000,
    );

    expect([back.observed, back.gated, back.windowsChanged]).toEqual([true, null, true]);
    expect(shape()).toEqual([['Ip-Patch', 5, 10_000, 3]]);
  });

  // S2 R13: "An answer other than 429 MUST reset the family's strikes to 0", a header-less maintenance 503 included.
  it('patch day: a 429, an HTML 503 maintenance page, a 429 read strikes 1, 0, 1 and gate the second 429 as a first strike', () => {
    const { answer, limiter } = rig(createFamilyLimiter({ family: 'search' }));
    const strikes = (status: number, at: number): readonly [number, number | null] => {
      const out = answer(
        status,
        status === 503 ? { 'Content-Type': 'text/html; charset=UTF-8' } : {},
        at,
      );
      return [limiter.strikes, out.gated?.appliedMs ?? null];
    };

    expect([strikes(429, 0), strikes(503, 61_000), strikes(429, 62_000)]).toEqual([
      [1, 60_000],
      [0, null],
      [1, 60_000],
    ]);
  });

  it('two 429s then a 200 read strikes 1, 2, 0 and tooManyRequests 1, 2, 2 with two 429 incidents', () => {
    const { answer, limiter, ring } = rig(createFamilyLimiter({ family: 'search' }));
    const read = (): readonly number[] => [limiter.strikes, limiter.tooManyRequests];

    answer(429, {}, 0);
    const afterFirst = read();
    answer(429, {}, 1000);
    const afterSecond = read();
    answer(200, {}, 2000);

    expect([afterFirst, afterSecond, read()]).toEqual([
      [1, 1],
      [2, 2],
      [0, 2],
    ]);
    expect(ring.list(-1)).toEqual([
      {
        atMs: 1000,
        kind: '429',
        family: 'search',
        origin: 'browser',
        gateSec: 60,
        strikes: 2,
        traceId: 't-9',
      },
      {
        atMs: 0,
        kind: '429',
        family: 'search',
        origin: 'browser',
        gateSec: 60,
        strikes: 1,
        traceId: 't-9',
      },
    ]);
  });

  it('a 200 carrying a 120 s restriction gates 120000 ms with no strike and one restricted incident with an empty origin', () => {
    const { answer, limiter, ring, log } = rig(createFamilyLimiter({ family: 'fetch' }));

    const out = answer(200, fetchHeaders('1:4:120'), 5000);

    expect(out.gated).toEqual({
      identity: 'id-1',
      family: 'fetch',
      appliedMs: 120000,
      gateUntilMs: 125000,
    });
    expect(limiter.gateUntil).toBe(125000);
    expect([limiter.strikes, limiter.tooManyRequests]).toEqual([0, 0]);
    expect(ring.list(-1)).toEqual([
      {
        atMs: 5000,
        kind: 'restricted',
        family: 'fetch',
        origin: '',
        gateSec: 120,
        strikes: 0,
        traceId: 't-9',
      },
    ]);
    expect(log.lines.filter((l) => l.fields['event'] === 'restriction')).toEqual([
      {
        level: 'warn',
        fields: {
          event: 'restriction',
          identity: 'id-1',
          family: 'fetch',
          gateMs: 120000,
          restrictionMs: 120000,
        },
      },
    ]);
  });

  it('a 429, a 400 and a 200 with headers resync and gate per R12 and R13, and status null answers observed false with windows, strikes, gate and the held slot unchanged', () => {
    const { answer, limiter, log } = rig(createFamilyLimiter({ family: 'fetch' }));

    const tooMany = answer(429, { ...fetchHeaders('6:4:0'), 'Retry-After': '5' }, 0);

    expect(tooMany).toMatchObject({ observed: true, burned: 6, windowsChanged: true });
    expect(tooMany.gated?.appliedMs).toBe(10000);
    expect(limiter.windows.map((w) => [w.max, w.live(0)])).toEqual([[6, 6]]);
    expect(limiter.strikes).toBe(1);

    const refused = answer(400, fetchHeaders('6:4:0'), 0);

    expect(refused).toEqual({ observed: true, burned: 0, gated: null, windowsChanged: false });
    expect(limiter.strikes).toBe(0);

    const ok = answer(200, fetchHeaders('2:4:0'), 20000);

    expect(ok).toEqual({ observed: true, burned: 2, gated: null, windowsChanged: true });
    expect(limiter.gateUntil).toBe(10000);
    expect(log.lines.map((l) => l.fields['event'])).toEqual([
      'resync',
      'foreign-spend',
      '429',
      'resync',
      'foreign-spend',
    ]);

    limiter.hold();
    answer(429, {}, 21000);
    const before = {
      windows: limiter.windows.map((w) => [w.max, w.live(21000), w.pending()]),
      strikes: limiter.strikes,
      gateUntil: limiter.gateUntil,
      lines: log.lines.length,
    };

    const lost = answer(null, fetchHeaders('6:4:120'), 21000);

    expect(lost).toEqual({ observed: false, burned: 0, gated: null, windowsChanged: false });
    expect({
      windows: limiter.windows.map((w) => [w.max, w.live(21000), w.pending()]),
      strikes: limiter.strikes,
      gateUntil: limiter.gateUntil,
      lines: log.lines.length,
    }).toEqual(before);
    expect(before.windows).toEqual([[6, 3, 1]]);
  });

  it('an answer that says nothing about pacing is observed false and still resets the strikes, while a bare 429 is observed', () => {
    const { answer, limiter } = rig(createFamilyLimiter({ family: 'fetch' }));

    const bare = answer(429, {}, 0);
    const silent = answer(200, {}, 1000);

    expect(bare.observed).toBe(true);
    expect(silent).toEqual({ observed: false, burned: 0, gated: null, windowsChanged: false });
    expect(limiter.strikes).toBe(0);
  });

  it('the recorded 400 trade2 11-id answer and a 200 with an error body do not gate and leave strikes at 0', () => {
    const file = parseJson(
      readFixture('packages/contracts/fixtures/trade2/r6.json'),
      RecordedSchema,
      'trade2 r6',
    );
    if (!file.ok) {
      throw new Error('r6.json does not parse');
    }
    const recorded = file.value;
    const { answer, limiter, ring } = rig(createFamilyLimiter({ family: 'fetch' }));
    limiter.strikes = 1;

    expect(recorded.status).toBe(400);
    expect(recorded.body).toContain('"error"');

    const refused = answer(recorded.status, recorded.headers, 0);
    const errorBody = answer(200, recorded.headers, 1000);

    expect(refused.gated).toBeNull();
    expect(errorBody.gated).toBeNull();
    expect(limiter.gateUntil).toBe(0);
    expect(limiter.strikes).toBe(0);
    expect(ring.list(-1)).toEqual([]);
  });
});
