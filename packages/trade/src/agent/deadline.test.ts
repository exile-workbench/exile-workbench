// @layer unit. S34 R7, AC7: a door's run is bounded on the monotonic clock; at the deadline its signal aborts and the answer is the deadline row.
import { describe, expect, it } from 'vitest';
import { SEND_ABORT } from '../client/send-timed.ts';
import { createFakeClock } from '../testing/fake-clock.ts';
import { AGENT_DEADLINE_MS, withDeadline } from './deadline.ts';

const PATH = '/v1/agent/trade/search';

type Held = { signal: AbortSignal | null };

const rig = (caller: AbortSignal, atDeadline?: () => string | null) => {
  const clock = createFakeClock({ monoMs: 1000 });
  const held: Held = { signal: null };
  const never = new Promise<string>(() => undefined);
  const settled: { value: unknown } = { value: 'pending' };
  const run = withDeadline<string>({
    monotonic: clock.mono.now,
    setTimer: clock.mono.setTimer,
    ms: AGENT_DEADLINE_MS.search,
    path: PATH,
    caller,
    run: async (signal) => {
      held.signal = signal;
      return never;
    },
    ...(atDeadline === undefined ? {} : { atDeadline }),
  });
  run
    .then((v) => {
      settled.value = v;
    })
    .catch(() => undefined);
  return { clock, held, run, settled };
};

describe('withDeadline', () => {
  it("at 85000 ms of fake monotonic time the run's signal aborts with the deadline reason and the answer is the deadline row", async () => {
    const { clock, held, run, settled } = rig(new AbortController().signal);
    await clock.advanceSettled(84_999);
    expect(settled.value).toBe('pending');
    expect(held.signal?.aborted).toBe(false);
    await clock.advanceSettled(1);
    expect(held.signal?.reason).toBe(SEND_ABORT.timeout);
    expect(await run).toEqual({
      ok: false,
      failure: { kind: 'deadline', path: PATH, seconds: 85 },
    });
  });

  it('the deadline counts from the arrival, a hook may answer instead, a settled run cancels its timer', async () => {
    const clock = createFakeClock({ monoMs: 0 });
    const early = withDeadline<string>({
      monotonic: clock.mono.now,
      setTimer: clock.mono.setTimer,
      ms: 10_000,
      arrivedAt: -4_000,
      path: '/v1/agent/rates',
      caller: new AbortController().signal,
      run: async () => new Promise<string>(() => undefined),
    });
    await clock.advanceSettled(6_000);
    expect(await early).toMatchObject({ failure: { kind: 'deadline', seconds: 10 } });

    const partial = rig(new AbortController().signal, () => 'partial answer');
    await partial.clock.advanceSettled(85_000);
    expect(await partial.run).toBe('partial answer');

    const quick = createFakeClock();
    const done = await withDeadline<string>({
      monotonic: quick.mono.now,
      setTimer: quick.mono.setTimer,
      ms: 10_000,
      path: '/v1/agent/rates',
      caller: new AbortController().signal,
      run: async () => Promise.resolve('answer'),
    });
    expect(done).toBe('answer');
    expect(quick.pendingTimers()).toBe(0);
  });

  it("a caller that hangs up aborts the run's signal as withdrawn, a stop as stopped", () => {
    const gone = new AbortController();
    const a = rig(gone.signal);
    gone.abort(new Error('client-gone'));
    expect(a.held.signal?.reason).toBe(SEND_ABORT.withdrawn);

    const stop = new AbortController();
    const b = rig(stop.signal);
    stop.abort(SEND_ABORT.stopped);
    expect(b.held.signal?.reason).toBe(SEND_ABORT.stopped);
  });

  it("every deadline sits under the old PoB client's own timeout (90 s, 600 s for price)", () => {
    expect(AGENT_DEADLINE_MS).toEqual({
      search: 85_000,
      characters: 85_000,
      price: 590_000,
      other: 10_000,
    });
  });
});
