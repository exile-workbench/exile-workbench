// @layer unit. S27 R17a / AC9: why the signal a transport holds was aborted: the timer, the caller's withdrawal or the daemon's stop.
import { describe, expect, it } from 'vitest';
import type { TransportRequest } from '../bank/types.ts';
import { createFakeClock } from '../testing/fake-clock.ts';
import { gameHarness } from './games.testing.ts';
import { SEND_ABORT, sendTimed } from './send-timed.ts';
import { createFakeTransport, silentAnswer } from './testing.ts';

const REQUEST: TransportRequest = { method: 'GET', path: '/any', body: null } as const;
const TIMEOUT_MS = 1000;

const rigOf = (caller: AbortSignal) => {
  const clock = createFakeClock({ wallMs: 1_800_000_000_000 });
  const held: { signal: AbortSignal | null } = { signal: null };
  const transport = createFakeTransport(async (req, signal) => {
    held.signal = signal;
    return silentAnswer(req, signal);
  });
  const sent = sendTimed({ transport, clock: clock.mono, timeoutMs: TIMEOUT_MS }, REQUEST, caller);
  return { clock, sent, reason: (): unknown => held.signal?.reason };
};

describe('sendTimed abort reasons', () => {
  it('the timer aborts with timeout, a caller with or without a reason of its own with withdrawn, and a stop with stopped, through AbortSignal.any too', async () => {
    const timed = rigOf(new AbortController().signal);
    await timed.clock.advanceSettled(TIMEOUT_MS);
    expect(await timed.sent).toMatchObject({ error: { cause: 'timeout' } });
    expect(timed.reason()).toBe(SEND_ABORT.timeout);

    for (const reason of [undefined, new Error('client-gone')]) {
      const caller = new AbortController();
      const gone = rigOf(caller.signal);
      caller.abort(reason);
      expect(await gone.sent).toMatchObject({ error: { cause: 'aborted' } });
      expect(gone.reason()).toBe(SEND_ABORT.withdrawn);
    }

    const stop = new AbortController();
    const stopped = rigOf(AbortSignal.any([new AbortController().signal, stop.signal]));
    stop.abort(SEND_ABORT.stopped);
    expect(await stopped.sent).toMatchObject({ error: { cause: 'aborted' } });
    expect(stopped.reason()).toBe(SEND_ABORT.stopped);
  });

  it('a shared read whose last waiter leaves at a stop aborts with stopped', async () => {
    const held: { signal: AbortSignal | null } = { signal: null };
    const { client } = gameHarness('poe2', async (req, signal) => {
      held.signal = signal;
      return silentAnswer(req, signal);
    });
    const stop = new AbortController();
    const read = client.leagues({ priority: 'click', origin: 'test', signal: stop.signal });
    await expect.poll(() => held.signal).not.toBeNull();
    stop.abort(SEND_ABORT.stopped);
    expect(await read).toMatchObject({ ok: false });
    expect(held.signal?.reason).toBe(SEND_ABORT.stopped);
  });

  it('the three reasons are errors that a module without the import tells apart by name, each writable as a fetch and a log serializer need, in a frozen container', () => {
    const reasons = Object.values(SEND_ABORT);
    expect(reasons.map((r) => r.name)).toEqual(['SendWithdrawn', 'SendTimeout', 'SendStopped']);
    expect(reasons.every((r) => r instanceof Error && !Object.isFrozen(r))).toBe(true);
    expect(Object.isFrozen(SEND_ABORT)).toBe(true);
  });
});
