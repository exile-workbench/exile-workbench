// @layer unit. The fake clock: `advance` fires timers in order without promise continuations, `advanceSettled` drains them after each timer.
import { describe, expect, it } from 'vitest';
import { createSaver } from '../bank/saver.ts';
import { createFakeClock } from './fake-clock.ts';
import { createFakeLog } from './fake-log.ts';
import { createFakeStore } from './fake-store.ts';

const startSave = () => {
  const clock = createFakeClock();
  const store = createFakeStore({ clock });
  store.scriptPutDurable([{ delayMs: 100 }]);
  const saver = createSaver({ store, mono: clock.mono, log: createFakeLog() });
  const outcome: { value: { ok: boolean; atMs: number } | null } = { value: null };
  saver.save([{ row: { kind: 'snapshot', id: 'own' }, json: '{}' }], { force: true }).then(
    (o) => {
      outcome.value = o;
    },
    (error: unknown) => {
      throw new Error(`save rejected: ${String(error)}`, { cause: error });
    },
  );
  return { clock, store, outcome };
};

describe('fake clock', () => {
  it('advanceSettled(300) over a store answering in 100 ms resolves the save at 100 with one putDurable call', async () => {
    const s = startSave();
    await s.clock.advanceSettled(300);
    expect(s.outcome.value).toEqual({ ok: true, atMs: 100 });
    expect(s.store.calls.map((c) => c.atMs)).toEqual([0]);
    expect(s.clock.mono.now()).toBe(300);
  });

  it('a timer re-arming every 1 ms over a 1000000 ms advance throws a wake loop instead of hanging', () => {
    const clock = createFakeClock();
    const rearm = (): void => {
      clock.mono.setTimer(1, rearm);
    };
    rearm();
    expect(() => {
      clock.advance(1_000_000);
    }).toThrow(/wake loop/u);
  });

  it('advance(300) runs no continuation between timers: the 250 ms attempt timeout fires before the store answer is seen', async () => {
    const s = startSave();
    s.clock.advance(300);
    await s.clock.advanceSettled(0);
    expect(s.store.calls.map((c) => c.atMs)).toEqual([0, 250]);
  });
});
