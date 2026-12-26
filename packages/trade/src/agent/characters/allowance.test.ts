// @layer unit. S35 R7, AC7: the character allowance on a fake monotonic clock.
import { describe, expect, it } from 'vitest';
import { createCharacterAllowance } from './allowance.ts';

describe('allowance', () => {
  it('19 calls and a PoE1 need of 2 answer agent cap with the wait, a fresh half needs 1 and is sent, the count reads 20 after, two requests run one after the other', async () => {
    let t = 1_000_000;
    const allowance = createCharacterAllowance(() => t);
    for (let i = 0; i < 19; i += 1) {
      allowance.count();
      t += 1000;
    }

    // The oldest call was at 1_000_000; now is 1_019_000: it leaves at 4_600_000, 3581 s from now.
    expect(allowance.admit(2)).toEqual({ ok: false, retryAfterSec: 3581 });
    expect(allowance.admit(1)).toEqual({ ok: true });
    allowance.count();
    expect(allowance.callsThisHour()).toBe(20);
    expect(allowance.cap).toBe(20);
    expect(allowance.admit(1)).toEqual({ ok: false, retryAfterSec: 3581 });

    t = 1_000_000 + 3_600_000;
    expect(allowance.callsThisHour()).toBe(19);
    expect(allowance.admit(1)).toEqual({ ok: true });

    const order: string[] = [];
    const { promise: held, resolve: release } = Promise.withResolvers<undefined>();
    const first = allowance.exclusive(async () => {
      order.push('first start');
      await held;
      order.push('first end');
      return 1;
    });
    const second = allowance.exclusive(async () => {
      order.push('second start');
      return await Promise.resolve(2);
    });
    await Promise.resolve();
    await Promise.resolve();
    expect(order).toEqual(['first start']);
    release(undefined);
    expect(await Promise.all([first, second])).toEqual([1, 2]);
    expect(order).toEqual(['first start', 'first end', 'second start']);
  });

  it('a failed request frees the turn and the wait is at least one second', async () => {
    const t = 5_000_000;
    const allowance = createCharacterAllowance(() => t);
    await expect(
      allowance.exclusive(async () => await Promise.reject(new Error('x'))),
    ).rejects.toThrow('x');
    expect(await allowance.exclusive(async () => await Promise.resolve('next'))).toBe('next');
    for (let i = 0; i < 20; i += 1) {
      allowance.count();
    }
    expect(allowance.admit(1)).toEqual({ ok: false, retryAfterSec: 3600 });
    expect(allowance.admit(0)).toEqual({ ok: true });
  });
});
