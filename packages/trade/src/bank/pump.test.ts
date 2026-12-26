// @layer unit. The pump (R11, R14, R17, R29, R31): AC19 the agent burst, AC24 to AC26 gates and deadlines, AC54 stop and abort, AC56 background off.
import type { Family, Priority } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { flush } from '@exile-workbench/config/testing';
import { createFakeClock } from '../testing/fake-clock.ts';
import { createBackgroundCeiling } from './background-ceiling.ts';
import { GATE_CEILING_MS } from './constants.ts';
import { createFamilyLimiter } from './family-limiter.ts';
import { createPump } from './pump.ts';
import type { Grant, RefusalReason } from './types.ts';
import { createWindow, type WindowSpec } from './window.ts';

const COLD_SEED: WindowSpec = { rule: '', max: 1, periodMs: 5000, timeoutMs: 5000 } as const;
// The trade2 search tier, recorded 10.10.2026 (spec, the trade2 notes).
const TRADE2_SEARCH: readonly WindowSpec[] = [
  { rule: 'Account', max: 3, periodMs: 5000, timeoutMs: 60000 },
  { rule: 'Ip', max: 8, periodMs: 10000, timeoutMs: 60000 },
  { rule: 'Ip', max: 15, periodMs: 60000, timeoutMs: 120000 },
  { rule: 'Ip', max: 60, periodMs: 300000, timeoutMs: 1800000 },
  { rule: 'Ip', max: 600, periodMs: 10800000, timeoutMs: 3600000 },
] as const;
const STEP_MS = 100;

type Answer = { readonly grant: Grant; readonly at: number };

type HarnessOptions = {
  readonly windows: readonly { readonly spec: WindowSpec; readonly releases?: readonly number[] }[];
  readonly family?: Family;
  readonly backgroundEnabled?: boolean;
  /** How long each pass's save takes, 0 when absent. */
  readonly saveMs?: number;
};

const harness = (opts: HarnessOptions) => {
  const clock = createFakeClock();
  const family = opts.family ?? 'search';
  const limiter = createFamilyLimiter({
    family,
    windows: opts.windows.map((w) => createWindow(w.spec, w.releases ?? [])),
  });
  const saves: string[][] = [];
  const pump = createPump({
    mono: clock.mono,
    limiterFor: () => limiter,
    ceilingFor: (() => {
      const ceiling = createBackgroundCeiling();
      return () => ceiling;
    })(),
    settle: async (batch) => {
      saves.push(batch.map((r) => r.origin));
      const saveMs = opts.saveMs ?? 0;
      if (saveMs === 0) {
        return clock.mono.now();
      }
      return await new Promise<number>((resolve) => {
        clock.mono.setTimer(saveMs, () => {
          resolve(clock.mono.now());
        });
      });
    },
    backgroundEnabled: opts.backgroundEnabled ?? true,
  });
  const answers = new Map<string, Answer>();
  const ask = (name: string, priority: Priority, signal?: AbortSignal): void => {
    pump
      .enqueue(
        { identity: 'own', family, priority, origin: name },
        signal ?? new AbortController().signal,
      )
      .then(
        (grant) => {
          answers.set(name, { grant, at: clock.mono.now() });
        },
        (error: unknown) => {
          throw error;
        },
      );
  };
  const run = async (ms: number): Promise<void> => {
    await flush(10);
    for (let done = 0; done < ms; done += STEP_MS) {
      clock.advance(Math.min(STEP_MS, ms - done));
      await flush(10);
    }
  };
  return { clock, limiter, pump, answers, saves, ask, run, family };
};

const refused = (reason: RefusalReason, retryAfterMs: number): Grant => ({
  kind: 'refused',
  reason,
  retryAfterMs,
});

// Five clicks on a full 1:5000 seed (projections 5500 to 27500 ms), three granted by t=20000.
const fiveClicksAt20s = async () => {
  const h = harness({ windows: [{ spec: COLD_SEED, releases: [5500] }] });
  for (const name of ['c1', 'c2', 'c3', 'c4', 'c5']) {
    h.ask(name, 'click');
  }
  await h.run(20000);
  expect([1, 2, 3].map((n) => h.answers.get(`c${String(n)}`))).toEqual([
    { grant: { kind: 'granted' }, at: 5500 },
    { grant: { kind: 'granted' }, at: 11000 },
    { grant: { kind: 'granted' }, at: 16500 },
  ]);
  expect(h.pump.queued('own', 'search')).toBe(2);
  return h;
};

describe('pump', () => {
  it('an agent burst of 30 on the trade2 search tier stops at 1 of 3 Account slots and the next click is granted with no wait', async () => {
    const h = harness({ windows: TRADE2_SEARCH.map((spec) => ({ spec })) });
    for (let n = 1; n <= 30; n += 1) {
      h.ask(`a${String(n)}`, 'agent');
    }
    await h.run(0);
    const agentGrants = [...h.answers.values()].filter((a) => a.grant.kind === 'granted');
    expect(agentGrants).toHaveLength(1);
    expect(h.pump.queued('own', 'search')).toBe(5);

    h.ask('click', 'click');
    await h.run(0);

    expect(h.answers.get('click')).toEqual({ grant: { kind: 'granted' }, at: 0 });
  });

  it('a 60 s gate evicts the queued background, agent and click jobs with retryAfter 60000 and a 20 s gate keeps the agent and the click', async () => {
    const queueThree = async () => {
      const h = harness({ windows: [{ spec: COLD_SEED, releases: [1000] }], family: 'fetch' });
      h.ask('b', 'background');
      h.ask('a', 'agent');
      h.ask('c', 'click');
      await h.run(0);
      expect(h.pump.queued('own', 'fetch')).toBe(3);
      return h;
    };
    const long = await queueThree();
    long.limiter.extendGate(60000);
    long.pump.onGate({ identity: 'own', family: 'fetch', appliedMs: 60000, gateUntilMs: 60000 });
    await long.run(0);
    expect(['b', 'a', 'c'].map((n) => long.answers.get(n))).toEqual(
      ['b', 'a', 'c'].map(() => ({ grant: refused('evicted', 60000), at: 0 })),
    );

    const short = await queueThree();
    short.limiter.extendGate(20000);
    short.pump.onGate({ identity: 'own', family: 'fetch', appliedMs: 20000, gateUntilMs: 20000 });
    await short.run(0);
    expect(short.answers.get('b')).toEqual({ grant: refused('evicted', 20000), at: 0 });
    expect(short.answers.has('a') || short.answers.has('c')).toBe(false);
    expect(short.pump.queued('own', 'fetch')).toBe(2);
  });

  it('a 429 with Retry-After 20 at t=20000 refuses the 4th and 5th queued clicks evicted', async () => {
    const h = await fiveClicksAt20s();
    h.limiter.extendGate(40000);
    h.pump.onGate({ identity: 'own', family: 'search', appliedMs: 20000, gateUntilMs: 40000 });
    await h.run(0);

    expect([h.answers.get('c4'), h.answers.get('c5')]).toEqual([
      { grant: refused('evicted', 20000), at: 20000 },
      { grant: refused('evicted', 20000), at: 20000 },
    ]);
  });

  it('a gate whose projected wait ends exactly at a queued click deadline keeps the click queued', async () => {
    const h = harness({ windows: [{ spec: COLD_SEED, releases: [1000] }] });
    h.ask('c', 'click');
    await h.run(0);
    // Admitted at 0, deadline 30000. The gate ends at 30000, the window frees at 1000: now + wait = deadline.
    h.limiter.extendGate(30000);
    h.pump.onGate({ identity: 'own', family: 'search', appliedMs: 30000, gateUntilMs: 30000 });
    await h.run(0);
    expect(h.answers.has('c')).toBe(false);
    expect(h.pump.queued('own', 'search')).toBe(1);
  });

  it('a 5 s gate while a 600 s gate is in force evicts with the 600000 ms the gate has left', async () => {
    const h = await fiveClicksAt20s();
    h.limiter.extendGate(620000);
    h.pump.onGate({ identity: 'own', family: 'search', appliedMs: 5000, gateUntilMs: 620000 });
    await h.run(0);

    expect([h.answers.get('c4'), h.answers.get('c5')]).toEqual([
      { grant: refused('evicted', 600000), at: 20000 },
      { grant: refused('evicted', 600000), at: 20000 },
    ]);
  });

  it('a new 1:20 s window at t=20000 with no gate refuses the 4th and 5th queued clicks wait-bound at t=30000', async () => {
    const h = await fiveClicksAt20s();
    h.limiter.learn(
      {
        windows: [{ rule: 'Account', max: 1, periodMs: 20000, timeoutMs: 60000, used: 1 }],
        retryAfterMs: 0,
        restrictionMs: 0,
        aboutPacing: true,
      },
      20000,
    );
    h.pump.wake();
    await h.run(9900);
    expect(h.answers.has('c4') || h.answers.has('c5')).toBe(false);

    await h.run(100);
    expect([h.answers.get('c4')?.at, h.answers.get('c5')?.at]).toEqual([30000, 30000]);
    expect([h.answers.get('c4')?.grant, h.answers.get('c5')?.grant]).toMatchObject([
      { kind: 'refused', reason: 'wait-bound' },
      { kind: 'refused', reason: 'wait-bound' },
    ]);
  });

  it('stop answers every queued job stopped and a queued caller aborting at t=1000 with the next wake at t=21600000 answers stopped at t=1000 with no grant', async () => {
    const stopped = harness({ windows: [{ spec: COLD_SEED, releases: [1000] }], family: 'fetch' });
    stopped.ask('b', 'background');
    stopped.ask('c', 'click');
    await stopped.run(0);
    stopped.pump.stop();
    stopped.ask('late', 'click');
    await stopped.run(0);
    expect(['b', 'c', 'late'].map((n) => stopped.answers.get(n))).toEqual(
      ['b', 'c', 'late'].map(() => ({ grant: { kind: 'stopped' }, at: 0 })),
    );

    const h = harness({ windows: [{ spec: COLD_SEED, releases: [1000] }], family: 'fetch' });
    const caller = new AbortController();
    h.ask('b', 'background', caller.signal);
    await h.run(0);
    h.limiter.extendGate(GATE_CEILING_MS);
    h.pump.wake();
    await h.run(1000);
    expect(h.answers.has('b')).toBe(false);

    caller.abort();
    await h.run(0);

    expect(h.answers.get('b')).toEqual({ grant: { kind: 'stopped' }, at: 1000 });
    expect(h.saves).toEqual([]);
    expect(h.clock.pendingTimers()).toBe(0);
  });

  it('background.enabled false refuses a background acquire background-off, leaves click and agent alone, and turning it off evicts 2 queued background jobs at once', async () => {
    const off = harness({
      windows: [{ spec: { rule: '', max: 10, periodMs: 1000, timeoutMs: 1000 } }],
      backgroundEnabled: false,
    });
    off.ask('b', 'background');
    off.ask('c', 'click');
    off.ask('a', 'agent');
    await off.run(0);
    expect(off.answers.get('b')).toEqual({ grant: refused('background-off', 3600000), at: 0 });
    expect([off.answers.get('c')?.grant, off.answers.get('a')?.grant]).toEqual([
      { kind: 'granted' },
      { kind: 'granted' },
    ]);

    const busy = harness({
      windows: [
        {
          spec: { rule: '', max: 10, periodMs: 1000, timeoutMs: 1000 },
          releases: Array.from({ length: 10 }, () => 500),
        },
      ],
      family: 'fetch',
    });
    busy.ask('b1', 'background');
    busy.ask('b2', 'background');
    await busy.run(0);
    expect(busy.pump.queued('own', 'fetch')).toBe(2);

    busy.pump.setBackgroundEnabled({ enabled: false });
    await busy.run(0);

    expect([busy.answers.get('b1'), busy.answers.get('b2')]).toEqual([
      { grant: refused('background-off', 3600000), at: 0 },
      { grant: refused('background-off', 3600000), at: 0 },
    ]);
  });

  it.each([
    ['ninja', { kind: 'granted' }],
    ['ninja-builds', refused('background-off', 3600000)],
    ['cdn', refused('background-off', 3600000)],
    ['search', refused('background-off', 3600000)],
  ] as const)(
    'background.enabled false: a background %s acquire answers %o, only poe.ninja prices are free of the switch',
    async (family, grant) => {
      const h = harness({
        windows: [{ spec: { rule: 'self', max: 4, periodMs: 60000, timeoutMs: 60000 } }],
        family,
        backgroundEnabled: false,
      });
      h.ask('b', 'background');
      await h.run(0);
      expect(h.answers.get('b')).toEqual({ grant, at: 0 });
    },
  );

  it('turning background.enabled off leaves a queued background ninja job queued, and it is granted at its own pace', async () => {
    const h = harness({
      windows: [
        { spec: { rule: 'self', max: 1, periodMs: 1000, timeoutMs: 1000 }, releases: [500] },
      ],
      family: 'ninja',
    });
    h.ask('b', 'background');
    await h.run(0);
    h.pump.setBackgroundEnabled({ enabled: false });
    await h.run(0);
    expect(h.answers.get('b')).toBeUndefined();
    await h.run(500);
    expect(h.answers.get('b')).toEqual({ grant: { kind: 'granted' }, at: 500 });
  });

  it('a click whose save resolves past its deadline is refused wait-bound with its slot freed', async () => {
    const h = harness({ windows: [{ spec: COLD_SEED }], saveMs: 31000 });
    h.ask('c', 'click');
    await h.run(31000);

    expect(h.answers.get('c')?.at).toBe(31000);
    expect(h.answers.get('c')?.grant).toMatchObject({ kind: 'refused', reason: 'wait-bound' });
    expect(h.limiter.windows[0]?.live(31000)).toBe(0);
  });

  it('a caller aborting while its pass saves answers stopped at once and its slot is freed at resolution', async () => {
    const h = harness({ windows: [{ spec: COLD_SEED }], saveMs: 1000 });
    const caller = new AbortController();
    h.ask('c', 'click', caller.signal);
    await h.run(500);
    caller.abort();
    await h.run(0);
    expect(h.answers.get('c')).toEqual({ grant: { kind: 'stopped' }, at: 500 });

    await h.run(500);
    expect(h.limiter.windows[0]?.live(1000)).toBe(0);
  });

  it('stop with a pass in flight answers its jobs stopped and keeps their slots spent', async () => {
    const h = harness({ windows: [{ spec: COLD_SEED }], saveMs: 1000 });
    h.ask('c', 'click');
    await h.run(500);
    h.pump.stop();
    await h.run(500);

    expect(h.answers.get('c')).toEqual({ grant: { kind: 'stopped' }, at: 500 });
    expect(h.limiter.windows[0]?.releases()).toEqual([6500]);
  });
});
