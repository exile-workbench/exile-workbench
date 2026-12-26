// @layer unit. S37 AC3, AC11 (R2, R3): the newest ended hour first, one hour earlier per 404, at most 4 requests, a refused
// grant or a failed answer ends the cycle; every send is observed on the `cdn` family, a GET to GGG's CDN with no cookie.
import { readFixture } from '@exile-workbench/config/testing';
import type { BankRequest, Grant, ObserveInput, TradeTransport } from '@exile-workbench/trade';
import { describe, expect, it } from 'vitest';
import { composeTrade } from '../../compose-trade.ts';
import {
  DIGEST_HOURS,
  digestPath,
  hoursToAsk,
  runDigestCycle,
  type CycleDeps,
  createMissingHours,
  missingHoursJson,
} from './digest-cycle.ts';

const HOUR = 3_600_000;
const HOUR_START = 1_796_824_800_000;
/** 10 min into the hour after next: the newest ended hour starts at HOUR_START + 1 h. */
const WALL = HOUR_START + 2 * HOUR + 600_000;

const digestBody = (): string =>
  readFixture('packages/pricing/src/rates-fallback/fixtures/cx-digest-poe2.json');

type Rig = {
  readonly deps: CycleDeps;
  readonly paths: string[];
  readonly acquired: BankRequest[];
  readonly observed: ObserveInput[];
};

/** A cycle over a fake bank and CDN: `answer(path)` gives each status and body, `grant` the bank's answer. */
const rigOf = (
  answer: (path: string) => { readonly status: number; readonly body: string },
  grant: Grant = { kind: 'granted' },
): Rig => {
  const paths: string[] = [];
  const acquired: BankRequest[] = [];
  const observed: ObserveInput[] = [];
  const transport: TradeTransport = {
    identity: { id: 'own', account: null, exit: 'direct' },
    send: async (req) => {
      paths.push(req.path);
      const { status, body } = answer(req.path);
      return Promise.resolve({
        ok: true,
        value: { status, headers: {}, body: new TextEncoder().encode(body) },
      });
    },
  };
  const deps: CycleDeps = {
    acquire: async (req) => {
      acquired.push(req);
      return Promise.resolve(grant);
    },
    observe: (o) => observed.push(o),
    transport,
    wallMs: () => WALL,
    monoMs: () => 0,
    missing: createMissingHours(),
    log: () => undefined,
  };
  return { deps, paths, acquired, observed };
};

const live = (): AbortSignal => new AbortController().signal;

describe('the digest cycle (S37 R2, R3)', () => {
  it('asks the newest ended hour and the 3 before it, newest first, only hours newer than the held one', () => {
    expect(DIGEST_HOURS).toBe(4);
    expect(hoursToAsk(WALL, null)).toEqual([
      HOUR_START + HOUR,
      HOUR_START,
      HOUR_START - HOUR,
      HOUR_START - 2 * HOUR,
    ]);
    expect(hoursToAsk(WALL, HOUR_START)).toEqual([HOUR_START + HOUR]);
    expect(hoursToAsk(WALL, HOUR_START + HOUR)).toEqual([]);
    expect(digestPath(HOUR_START)).toBe('/api/currency-exchange/poe2/1796824800');
  });

  it('steps back over a 404 and holds the next hour, sending no third request (AC3)', async () => {
    const rig = rigOf((path) =>
      path === digestPath(HOUR_START)
        ? { status: 200, body: digestBody() }
        : { status: 404, body: '{"next_change_id":1,"markets":[]}' },
    );
    const held = await runDigestCycle(rig.deps, null, live());
    expect(rig.paths).toEqual([digestPath(HOUR_START + HOUR), digestPath(HOUR_START)]);
    if (typeof held === 'string') {
      throw new Error(`no hour held: ${held}`);
    }
    expect(held.hourStartMs).toBe(HOUR_START);
    expect(held.bodySha256).toMatch(/^[0-9a-f]{64}$/);
    expect(held.digest.markets).toHaveLength(7);
    expect(rig.acquired.map((r) => [r.family, r.priority])).toEqual([
      ['cdn', 'background'],
      ['cdn', 'background'],
    ]);
    expect(rig.observed.map((o) => [o.family, o.status])).toEqual([
      ['cdn', 404],
      ['cdn', 200],
    ]);
  });

  it('asks two hours as GETs on the CDN host through background cdn grants, with only Accept and User-Agent (AC11)', async () => {
    const calls: {
      readonly url: string;
      readonly method: string | undefined;
      readonly headers: unknown;
    }[] = [];
    // The composition root's `cdn` transport (compose-trade.ts), over a fake http; DPAPI fails, so no disk.
    const trade = composeTrade({
      inputs: { transports: [] },
      clock: {
        nowMs: () => WALL,
        monoMs: () => 0,
        sleep: async () => Promise.resolve(),
        setTimer: () => () => undefined,
        random: () => 0,
        runId: () => '0'.repeat(32),
      },
      dataDir: 'unused',
      section: { contact: 'user@example.com' },
      version: '0.1.0',
      http: async (url, init) => {
        calls.push({ url, method: init.method, headers: init.headers });
        const published = url.endsWith(digestPath(HOUR_START));
        return Promise.resolve(
          new Response(published ? digestBody() : '{"markets":[]}', {
            status: published ? 200 : 404,
          }),
        );
      },
      dpapi: () => {
        throw new Error('no DPAPI in a unit test');
      },
    });
    const cdn = trade.cdn;
    if (cdn === null || cdn === undefined) {
      throw new Error('no cdn transport');
    }
    const rig = rigOf(() => ({ status: 500, body: '' }));

    const held = await runDigestCycle({ ...rig.deps, transport: cdn }, null, live());

    expect(typeof held === 'string' ? held : held.hourStartMs).toBe(HOUR_START);
    const headers = {
      Accept: 'application/json',
      'User-Agent': 'ExileWorkbench/0.1.0 (contact: user@example.com)',
    };
    expect(calls).toEqual([
      {
        url: `https://web.poecdn.com/api/currency-exchange/poe2/${String((HOUR_START + HOUR) / 1000)}`,
        method: 'GET',
        headers,
      },
      {
        url: `https://web.poecdn.com/api/currency-exchange/poe2/${String(HOUR_START / 1000)}`,
        method: 'GET',
        headers,
      },
    ]);
    expect(rig.acquired.map((r) => [r.family, r.priority])).toEqual([
      ['cdn', 'background'],
      ['cdn', 'background'],
    ]);
  });

  it('holds nothing after four 404s (AC3)', async () => {
    const rig = rigOf(() => ({ status: 404, body: '{"markets":[]}' }));
    expect(await runDigestCycle(rig.deps, null, live())).toBe('none');
    expect(rig.paths).toHaveLength(4);
  });

  it('ends the cycle on a 5xx or a body that does not parse, holding nothing', async () => {
    const failing = rigOf(() => ({ status: 503, body: '' }));
    expect(await runDigestCycle(failing.deps, null, live())).toBe('failed');
    expect(failing.paths).toHaveLength(1);
    const garbled = rigOf(() => ({ status: 200, body: '{"markets":"none"}' }));
    expect(await runDigestCycle(garbled.deps, null, live())).toBe('failed');
    expect(garbled.paths).toHaveLength(1);
  });

  it('sends nothing when the bank refuses the grant', async () => {
    const rig = rigOf(() => ({ status: 200, body: digestBody() }), {
      kind: 'refused',
      retryAfterMs: 1000,
      reason: 'gated',
    });
    expect(await runDigestCycle(rig.deps, null, live())).toBe('refused');
    expect(rig.paths).toEqual([]);
    expect(rig.observed).toEqual([]);
  });

  it('rethrows a stop instead of logging it as a failed hour (W5)', async () => {
    const stop = new AbortController();
    const logged: unknown[] = [];
    const rig = rigOf(() => {
      stop.abort(new Error('daemon stop'));
      return { status: 404, body: '{"markets":[]}' };
    });
    await expect(
      runDigestCycle({ ...rig.deps, log: (f) => logged.push(f) }, null, stop.signal),
    ).rejects.toThrow('daemon stop');
    expect(rig.paths).toHaveLength(1);
    expect(logged).toEqual([]);
  });

  // One clock both cycles read: the wall names the hours, the monotonic clock times the retries.
  const clocked = (rig: Rig, clock: { wall: number; mono: number }): CycleDeps => ({
    ...rig.deps,
    wallMs: () => clock.wall,
    monoMs: () => clock.mono,
  });

  it('R3a: a market with no digest, a cycle every 10 min for 3 h, costs 6 404s in the first hour and 3 in each next one (the newest twice, then once more when older)', async () => {
    const rig = rigOf(() => ({ status: 404, body: '' }));
    const clock = { wall: WALL, mono: 0 };
    const deps = clocked(rig, clock);
    const perHour: number[] = [];
    for (let cycle = 0; cycle < 18; cycle += 1) {
      const before = rig.paths.length;
      expect(await runDigestCycle(deps, null, live())).toBe('none');
      const hour = Math.floor(cycle / 6);
      perHour[hour] = (perHour[hour] ?? 0) + rig.paths.length - before;
      clock.wall += 600_000;
      clock.mono += 600_000;
    }
    expect(perHour).toEqual([6, 3, 3]);
  });

  it('W11: a start after a start that found 4 hours missing asks only the newest hour', async () => {
    const first = rigOf(() => ({ status: 404, body: '' }));
    expect(await runDigestCycle(clocked(first, { wall: WALL, mono: 0 }), null, live())).toBe(
      'none',
    );
    expect(first.paths).toHaveLength(4);
    const restarted = rigOf(() => ({ status: 404, body: '' }));
    const deps = {
      ...clocked(restarted, { wall: WALL + 600_000, mono: 0 }),
      missing: createMissingHours(missingHoursJson(first.deps.missing)),
    };
    expect(await runDigestCycle(deps, null, live())).toBe('none');
    expect(restarted.paths).toEqual([digestPath(Math.floor(WALL / HOUR) * HOUR - HOUR)]);
  });

  it('W11: an hour that answered 404 while newest and is published late is held once it is older', async () => {
    const newest = Math.floor(WALL / HOUR) * HOUR - HOUR;
    const published = new Set<string>();
    const rig = rigOf((path) =>
      published.has(path) ? { status: 200, body: digestBody() } : { status: 404, body: '' },
    );
    const clock = { wall: WALL, mono: 0 };
    expect(await runDigestCycle(clocked(rig, clock), null, live())).toBe('none');
    published.add(digestPath(newest));
    clock.wall += HOUR;
    clock.mono += HOUR;
    expect(await runDigestCycle(clocked(rig, clock), null, live())).toMatchObject({
      hourStartMs: newest,
    });
  });

  it('W11 (TS-REV-7): a wall clock that jumps 40 min while 5 min pass does not ask the newest hour again', async () => {
    const rig = rigOf(() => ({ status: 404, body: '' }));
    const clock = { wall: WALL, mono: 0 };
    expect(await runDigestCycle(clocked(rig, clock), null, live())).toBe('none');
    const asked = rig.paths.length;
    clock.wall += 2_400_000;
    clock.mono += 300_000;
    expect(await runDigestCycle(clocked(rig, clock), null, live())).toBe('none');
    expect(rig.paths).toHaveLength(asked);
  });
});
