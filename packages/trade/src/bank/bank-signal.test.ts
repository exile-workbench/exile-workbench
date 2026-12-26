// @layer module. S2 AC54, S6 R23a (D-172a): the REAL bank under the composite signals the daemon builds (the run signal
// any([stop, cancel]), each acquire any([stop, run])): a withdrawn acquire takes no slot, a cancel after the grant
// changes no count, and N granted or withdrawn acquires leave no signal alive behind the long-lived stop signal.
import { getEventListeners } from 'node:events';
import v8 from 'node:v8';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import { flush } from '@exile-workbench/config/testing';
import { createFakeClock, type FakeClock } from '../testing/fake-clock.ts';
import { createFakeLog } from '../testing/fake-log.ts';
import { createBank, type BankPersistence, type CoreBank } from './bank.ts';
import type { BankRequest, Grant, TransportIdentity } from './types.ts';

const OWN: TransportIdentity = { id: 'own', account: 'acc', exit: 'direct' } as const;
const HIST = {
  identity: 'own',
  family: 'history',
  priority: 'click',
  origin: 'test',
} as const satisfies BankRequest;
const N = 150;

v8.setFlagsFromString('--expose-gc');
const gcOf = (value: unknown): (() => void) => {
  if (typeof value !== 'function') {
    throw new Error('no gc: --expose-gc did not take');
  }
  return () => {
    Reflect.apply(value, undefined, []);
  };
};
const gc = gcOf(vm.runInNewContext('gc'));

const collect = async (): Promise<void> => {
  for (let i = 0; i < 6; i += 1) {
    gc();
    await new Promise((resolve) => {
      // eslint-disable-next-line no-restricted-globals -- a GC check needs a real macrotask: a WeakRef target stays held until its job ends
      setTimeout(resolve, 10);
    });
  }
};

const persistence = (clock: FakeClock): BankPersistence => ({
  load: async () => Promise.resolve(),
  unread: () => false,
  settle: async () => {
    await Promise.resolve();
    return clock.mono.now();
  },
  saveOn: async () => Promise.resolve(),
  health: () => ({ consecutiveFailures: 0, lastStoredMs: null }),
  stop: () => undefined,
});

type Rig = { readonly clock: FakeClock; readonly bank: CoreBank };

const rig = async (): Promise<Rig> => {
  const clock = createFakeClock({ wallMs: 1_800_000_000_000 });
  const bank = await createBank({
    identities: [OWN],
    mono: clock.mono,
    wall: clock.wall,
    log: createFakeLog(),
    persistence: persistence(clock),
    backgroundEnabled: () => false,
  });
  return { clock, bank };
};

type Pending = { grant: Grant | null };

const start = (r: Rig, signal: AbortSignal): Pending => {
  const p: Pending = { grant: null };
  r.bank.acquire(HIST, signal).then(
    (grant) => {
      p.grant = grant;
    },
    () => undefined,
  );
  return p;
};

const advance = async (r: Rig, ms: number): Promise<void> => {
  r.clock.advance(ms);
  await flush(30);
};

const daemonSignal = (stop: AbortSignal, cancel: AbortSignal): AbortSignal =>
  AbortSignal.any([stop, AbortSignal.any([stop, cancel])]);

const aliveOf = (refs: readonly WeakRef<AbortSignal>[]): number =>
  refs.filter((ref) => ref.deref() !== undefined).length;

describe('bank acquire signals', () => {
  it('a granted acquire keeps no abort listener on its signal, and N granted composite signals do not outlive the stop signal', async () => {
    const r = await rig();
    const stop = new AbortController();
    const refs: WeakRef<AbortSignal>[] = [];
    const listeners: number[] = [];
    for (let i = 0; i < N; i += 1) {
      const signal = daemonSignal(stop.signal, new AbortController().signal);
      refs.push(new WeakRef(signal));
      const p = start(r, signal);
      await advance(r, 5600);
      expect(p.grant).toEqual({ kind: 'granted' });
      listeners.push(getEventListeners(signal, 'abort').length);
    }
    await collect();

    expect(new Set(listeners)).toEqual(new Set([0]));
    expect(aliveOf(refs)).toBeLessThan(N / 10);
    expect(stop.signal.aborted).toBe(false);
  }, 60_000);

  it('N acquires withdrawn while queued are answered stopped and do not outlive the stop signal', async () => {
    const r = await rig();
    const stop = new AbortController();
    const refs: WeakRef<AbortSignal>[] = [];
    start(r, new AbortController().signal);
    await flush(30);
    for (let i = 0; i < N; i += 1) {
      const cancel = new AbortController();
      const signal = daemonSignal(stop.signal, cancel.signal);
      refs.push(new WeakRef(signal));
      const p = start(r, signal);
      await advance(r, 10);
      cancel.abort();
      await flush(30);
      expect(p.grant).toEqual({ kind: 'stopped' });
    }
    await collect();

    expect(aliveOf(refs)).toBeLessThan(N / 10);
  }, 60_000);
});
