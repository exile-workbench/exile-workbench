// @layer unit. S21 R12, AC11: acquire's onAdmitted runs once at admission with the projected wait and onGranted once at
// the grant, neither on a refused, withdrawn or stopped request, and a throwing hook changes nothing but one log line.
import { describe, expect, it } from 'vitest';
import { flush } from '@exile-workbench/config/testing';
import { createFakeClock, type FakeClock } from '../testing/fake-clock.ts';
import { createFakeLog, type FakeLog } from '../testing/fake-log.ts';
import { createBank, type BankPersistence, type CoreBank } from './bank.ts';
import type { AcquireHooks, BankRequest, Grant, TransportIdentity } from './types.ts';

const OWN: TransportIdentity = { id: 'own', account: null, exit: 'direct' } as const;
const SEARCH = {
  identity: 'own',
  family: 'search',
  priority: 'click',
  origin: 'panel',
} as const satisfies BankRequest;
// The cold seed (max 1, 5000 ms, 500 ms pad): a slot held at t=0 frees at 5500.
const COLD_SLOT_MS = 5500;

type Rig = { readonly clock: FakeClock; readonly bank: CoreBank; readonly log: FakeLog };

const persistenceOf = (clock: FakeClock): BankPersistence => ({
  load: async () => {
    await Promise.resolve();
  },
  unread: () => false,
  settle: async () => {
    await Promise.resolve();
    return clock.mono.now();
  },
  saveOn: async () => {
    await Promise.resolve();
  },
  health: () => ({ consecutiveFailures: 0, lastStoredMs: null }),
  stop: () => undefined,
});

const rig = async (): Promise<Rig> => {
  const clock = createFakeClock({ wallMs: 1_800_000_000_000 });
  const log = createFakeLog();
  const bank = await createBank({
    identities: [OWN],
    mono: clock.mono,
    wall: clock.wall,
    log,
    persistence: persistenceOf(clock),
    backgroundEnabled: () => false,
  });
  return { clock, bank, log };
};

type Calls = { readonly admitted: number[]; granted: number; grant: Grant | null };

const watched = (): { readonly calls: Calls; readonly hooks: AcquireHooks } => {
  const calls: Calls = { admitted: [], granted: 0, grant: null };
  return {
    calls,
    hooks: {
      onAdmitted: (waitMs) => {
        calls.admitted.push(waitMs);
      },
      onGranted: () => {
        calls.granted += 1;
      },
    },
  };
};

const start = (r: Rig, hooks: AcquireHooks, signal = new AbortController().signal): Calls => {
  const calls: Calls = { admitted: [], granted: 0, grant: null };
  r.bank
    .acquire(SEARCH, signal, {
      onAdmitted: (waitMs) => {
        calls.admitted.push(waitMs);
        hooks.onAdmitted?.(waitMs);
      },
      onGranted: () => {
        calls.granted += 1;
        hooks.onGranted?.();
      },
    })
    .then(
      (grant) => {
        calls.grant = grant;
      },
      () => undefined,
    );
  return calls;
};

const hookLines = (log: FakeLog): unknown[] =>
  log.lines.filter((l) => l.fields['event'] === 'bank.hook-failed').map((l) => l.fields['hook']);

describe('acquire hooks', () => {
  it('a search on the free cold slot is admitted at 0 at once and granted once', async () => {
    const r = await rig();

    const first = start(r, {});
    const admittedAtOnce = [...first.admitted];
    await flush();

    expect(admittedAtOnce).toEqual([0]);
    expect(first).toEqual({ admitted: [0], granted: 1, grant: { kind: 'granted' } });
  });

  it('a search behind the full window is admitted at once with the 5500 ms wait and granted only when the slot frees', async () => {
    const r = await rig();
    start(r, {});
    const second = start(r, {});
    const admittedAtOnce = [...second.admitted];
    await flush();
    const grantedBefore = second.granted;

    r.clock.advance(COLD_SLOT_MS);
    await flush();

    expect(admittedAtOnce).toEqual([COLD_SLOT_MS]);
    expect(grantedBefore).toBe(0);
    expect(second).toEqual({ admitted: [COLD_SLOT_MS], granted: 1, grant: { kind: 'granted' } });
  });

  it('searches queued up to the 30000 ms bound are admitted with their waits, and the one past it is refused with no hook run', async () => {
    const r = await rig();
    start(r, {});
    start(r, {});

    const queued = [2, 3, 4, 5].map(() => start(r, {}));
    const refused = start(r, {});
    await flush();

    expect(queued.map((q) => q.admitted)).toEqual([[11000], [16500], [22000], [27500]]);
    expect(refused).toEqual({
      admitted: [],
      granted: 0,
      grant: { kind: 'refused', reason: 'wait-bound', retryAfterMs: 33000 },
    });
  });

  it('a request withdrawn before it is asked runs no hook and answers stopped', async () => {
    const r = await rig();
    const gone = new AbortController();
    gone.abort();

    const withdrawn = start(r, {}, gone.signal);
    await flush();

    expect(withdrawn).toEqual({ admitted: [], granted: 0, grant: { kind: 'stopped' } });
  });

  it('a request queued, then aborted, runs onAdmitted once and onGranted never, even after its slot frees', async () => {
    const r = await rig();
    start(r, {});
    const gone = new AbortController();
    const queued = start(r, {}, gone.signal);
    await flush();

    gone.abort();
    await flush();
    r.clock.advance(COLD_SLOT_MS);
    await flush();

    expect(queued).toEqual({ admitted: [COLD_SLOT_MS], granted: 0, grant: { kind: 'stopped' } });
  });

  it('stop answers every queued request stopped with no onGranted', async () => {
    const r = await rig();
    start(r, {});
    const queued = [1, 2, 3].map(() => start(r, {}));
    await flush();

    await r.bank.stop();
    await flush();

    expect(queued.map((q) => [q.granted, q.grant])).toEqual(
      queued.map(() => [0, { kind: 'stopped' }]),
    );
  });

  it('a request after stop runs no hook and answers stopped', async () => {
    const r = await rig();
    await r.bank.stop();

    const late = start(r, {});
    await flush();

    expect(late).toEqual({ admitted: [], granted: 0, grant: { kind: 'stopped' } });
    expect(hookLines(r.log)).toEqual([]);
  });

  it('a throwing onAdmitted or onGranted yields the same grants as no hook and logs one line per throw', async () => {
    const plain = await rig();
    const throwing = await rig();
    const boom = (): never => {
      throw new Error('hook broke');
    };
    const asked = [0, 1].map(() => ({
      plain: start(plain, watched().hooks),
      throwing: start(throwing, { onAdmitted: boom, onGranted: boom }),
    }));
    await flush();
    plain.clock.advance(COLD_SLOT_MS);
    throwing.clock.advance(COLD_SLOT_MS);
    await flush();

    expect(asked.map((a) => a.throwing.grant)).toEqual(asked.map((a) => a.plain.grant));
    expect(asked.map((a) => a.throwing.grant)).toEqual([{ kind: 'granted' }, { kind: 'granted' }]);
    expect(hookLines(throwing.log)).toEqual(['onAdmitted', 'onAdmitted', 'onGranted', 'onGranted']);
    expect(hookLines(plain.log)).toEqual([]);
  });
});
