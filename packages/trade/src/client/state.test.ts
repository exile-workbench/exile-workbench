// @layer unit. Client state (R21, R25): the archive-degraded flag and its recovery, and the /status snapshot.
import { describe, expect, it } from 'vitest';
import { createFakeClock } from '../testing/fake-clock.ts';
import {
  APPEND_TIMEOUT_MS,
  WRITABLE_CHECK_INTERVAL_MS,
  createClientState,
  type ArchiveWritable,
} from './state.ts';

const throwingWritable: ArchiveWritable = () => {
  throw new Error('status() must not touch the archive');
};

describe('state', () => {
  it('status answers with throwing archive and transport fakes, counts each kind and outcome, and reads session unknown, then refused after a 401, then ok after a later 200', () => {
    const clock = createFakeClock();
    const state = createClientState({ clock: clock.mono, archiveWritable: throwingWritable });

    const start = state.status();
    expect(start.session).toBe('unknown');
    expect(start.archiveDegraded).toBe(false);
    expect(Object.values(start.sent).every((n) => n === 0)).toBe(true);
    expect(Object.values(start.outcomes).every((n) => n === 0)).toBe(true);

    // AC20's five requests: a search, a 3-chunk fetch and an exchange, all answered 200.
    state.noteSent('search');
    state.noteOutcome('ok', null, 200);
    for (let i = 0; i < 3; i += 1) {
      state.noteSent('fetch');
      state.noteOutcome('ok', null, 200);
    }
    state.noteSent('exchange');
    state.noteOutcome('ok', null, 200);
    expect(state.status().session).toBe('ok');

    state.noteSent('search');
    state.noteOutcome('trade-error', 'session', 401);
    expect(state.status().session).toBe('refused');

    // A 429 rate limit says nothing about the session.
    state.noteSent('fetch');
    state.noteOutcome('trade-error', 'rate-limited', 429);
    state.noteSent('leagues');
    state.noteOutcome('timeout', null, null);
    expect(state.status().session).toBe('refused');

    state.noteSent('trade-data');
    state.noteOutcome('ok', null, 200);

    const end = state.status();
    expect(end.session).toBe('ok');
    expect(end.sent).toEqual({
      search: 2,
      fetch: 4,
      exchange: 1,
      leagues: 1,
      'trade-data': 1,
      history: 0,
      account: 0,
      stash: 0,
    });
    expect(end.outcomes).toEqual({
      ok: 6,
      'trade-error': 2,
      http: 0,
      challenge: 0,
      shape: 0,
      timeout: 1,
      network: 0,
      aborted: 0,
      'too-large': 0,
    });

    // The snapshot is a copy: a later count does not move it.
    state.noteSent('search');
    expect(end.sent.search).toBe(2);
  });

  it('degraded is set by a failed or 5000 ms append, cleared by a successful append or a true writable check, and the check runs at most once per 60000 ms', async () => {
    const clock = createFakeClock();
    let writable = false;
    let checks = 0;
    const archiveWritable: ArchiveWritable = async (signal) => {
      expect(signal).toBeInstanceOf(AbortSignal);
      checks += 1;
      return await Promise.resolve(writable);
    };
    const state = createClientState({ clock: clock.mono, archiveWritable });

    expect(await state.archiveGate('background')).toBeNull();

    // A failed append degrades, then a successful one clears.
    state.noteAppend({ ok: false });
    expect(state.status().archiveDegraded).toBe(true);
    expect(await state.archiveGate('click')).toBeNull();
    const refused = await state.archiveGate('agent');
    expect(refused).toEqual({
      kind: 'refused',
      reason: 'archive-down',
      retryAfterMs: WRITABLE_CHECK_INTERVAL_MS,
      detail: 'the trade archive is not writable',
    });
    state.noteAppend({ ok: true });
    expect(state.status().archiveDegraded).toBe(false);
    expect(await state.archiveGate('background')).toBeNull();

    // An append that has not finished at 5000 ms counts as failed (the caller's timer reports it).
    let settled = false;
    clock.mono.setTimer(APPEND_TIMEOUT_MS, () => {
      if (!settled) {
        settled = true;
        state.noteAppend({ ok: false });
      }
    });
    clock.advance(APPEND_TIMEOUT_MS - 1);
    expect(state.status().archiveDegraded).toBe(false);
    clock.advance(1);
    expect(state.status().archiveDegraded).toBe(true);
    expect(APPEND_TIMEOUT_MS).toBe(5000);

    // While degraded, only background and agent calls are gated, and the check waits its interval.
    expect((await state.archiveGate('background'))?.reason).toBe('archive-down');
    expect(checks).toBe(0);
    clock.advance(WRITABLE_CHECK_INTERVAL_MS - 1);
    expect((await state.archiveGate('background'))?.retryAfterMs).toBe(1);
    expect(checks).toBe(0);

    clock.advance(1);
    expect((await state.archiveGate('background'))?.reason).toBe('archive-down');
    expect(checks).toBe(1);
    // A false answer restarts the interval: no second check inside it.
    clock.advance(WRITABLE_CHECK_INTERVAL_MS - 1);
    expect((await state.archiveGate('agent'))?.reason).toBe('archive-down');
    expect(checks).toBe(1);

    writable = true;
    clock.advance(1);
    expect(await state.archiveGate('background')).toBeNull();
    expect(checks).toBe(2);
    expect(state.status().archiveDegraded).toBe(false);
    expect(await state.archiveGate('background')).toBeNull();
    expect(checks).toBe(2);
    expect(WRITABLE_CHECK_INTERVAL_MS).toBe(60_000);
  });

  it('concurrent gated calls share one writable check and a rejected check reads as not writable', async () => {
    const clock = createFakeClock();
    let checks = 0;
    const check = Promise.withResolvers<boolean>();
    const archiveWritable: ArchiveWritable = async () => {
      checks += 1;
      return await check.promise;
    };
    const state = createClientState({ clock: clock.mono, archiveWritable });
    state.noteAppend({ ok: false });
    clock.advance(WRITABLE_CHECK_INTERVAL_MS);

    const first = state.archiveGate('background');
    const second = state.archiveGate('agent');
    check.resolve(true);
    expect(await first).toBeNull();
    expect(await second).toBeNull();
    expect(checks).toBe(1);

    const rejecting = createClientState({
      clock: clock.mono,
      archiveWritable: async () => {
        await Promise.resolve();
        throw new Error('disk gone');
      },
    });
    rejecting.noteAppend({ ok: false });
    clock.advance(WRITABLE_CHECK_INTERVAL_MS);
    expect((await rejecting.archiveGate('background'))?.reason).toBe('archive-down');
    expect(rejecting.status().archiveDegraded).toBe(true);
  });

  it('the shared writable check runs on its own signal and is cancelled only when its last waiter aborts', async () => {
    const clock = createFakeClock();
    const seen: { signal: AbortSignal | null } = { signal: null };
    const state = createClientState({
      clock: clock.mono,
      archiveWritable: async (signal) =>
        new Promise<boolean>((resolve) => {
          seen.signal = signal;
          signal.addEventListener('abort', () => {
            resolve(false);
          });
        }),
    });
    state.noteAppend({ ok: false });
    clock.advance(WRITABLE_CHECK_INTERVAL_MS);
    const first = new AbortController();
    const second = new AbortController();
    const a = state.archiveGate('background', first.signal);
    const b = state.archiveGate('agent', second.signal);
    first.abort();
    expect(await a).toBeNull();
    expect(seen.signal).not.toBe(first.signal);
    expect(seen.signal?.aborted).toBe(false);
    second.abort();
    expect(await b).toBeNull();
    expect(seen.signal?.aborted).toBe(true);
  });
});
