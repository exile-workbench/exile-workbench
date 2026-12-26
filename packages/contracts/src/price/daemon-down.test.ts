// @layer unit. S16 R34, AC36 (amended 09.12.2026): main's 502 body carries the daemon's state typed: starting, restarting with its attempt, failed; anything else is refused.
import { describe, expect, it } from 'vitest';
import { DaemonUnavailableSchema } from './daemon-down.ts';

const body = (daemon: unknown): unknown => ({ ok: false, error: 'x', detail: null, daemon });

describe('DaemonUnavailable', () => {
  it('takes a starting, a restarting and a failed state', () => {
    for (const daemon of [
      { state: 'starting', elapsedSec: 23, attempt: null, of: null },
      { state: 'restarting', elapsedSec: 4, attempt: 2, of: 3 },
      { state: 'failed', elapsedSec: 0, attempt: null, of: null },
    ]) {
      expect(DaemonUnavailableSchema.safeParse(body(daemon)).success).toBe(true);
    }
  });

  it('refuses an unknown state, a negative elapsed time, a missing member and an extra one', () => {
    for (const daemon of [
      { state: 'paused', elapsedSec: 0, attempt: null, of: null },
      { state: 'starting', elapsedSec: -1, attempt: null, of: null },
      { state: 'starting', elapsedSec: 1, attempt: null },
      { state: 'starting', elapsedSec: 1, attempt: null, of: null, extra: 1 },
    ]) {
      expect(DaemonUnavailableSchema.safeParse(body(daemon)).success).toBe(false);
    }
    expect(DaemonUnavailableSchema.safeParse({ ok: false, error: 'x' }).success).toBe(false);
  });
});
