// @layer unit. The limiter registry and the family limiter: AC2 one search limiter for both games (R2), first use (R1), `history` by account (R9), gate, free and spend.
import { describe, expect, it } from 'vitest';
import { parseRateHeaders, type ParsedRate } from './headers.ts';
import { createFamilyLimiter } from './family-limiter.ts';
import { createRegistry } from './registry.ts';

// The trade2 search tier (S2 spec Evidence, recorded 10.10.2026), its Ip states `a:10,b:60,c:300,d:10800`.
const searchAnswer = (
  account: number,
  ip: readonly [number, number, number, number],
): ParsedRate => {
  const rate = parseRateHeaders(
    {
      'X-Rate-Limit-Rules': 'Account,Ip',
      'X-Rate-Limit-Account': '3:5:60',
      'X-Rate-Limit-Account-State': `${String(account)}:5:0`,
      'X-Rate-Limit-Ip': '8:10:60,15:60:120,60:300:1800,600:10800:3600',
      'X-Rate-Limit-Ip-State': `${String(ip[0])}:10:0,${String(ip[1])}:60:0,${String(ip[2])}:300:0,${String(ip[3])}:10800:0`,
    },
    200,
  );
  if (rate === null) {
    throw new Error('expected an observation');
  }
  return rate;
};

describe('registry', () => {
  it('the recorded trade2 search counters observed as PoE1, PoE2, PoE1 answers on one identity keep one search limiter and burn nothing', () => {
    const registry = createRegistry();
    const primed = registry.limiterFor('id-a', 'acct-a', 'search');
    if (primed === null) {
      throw new Error('expected a limiter');
    }
    // Priming: 10 earlier requests on the 3 h window, learned long enough ago that the burst term has aged out.
    primed.learn(searchAnswer(0, [0, 0, 0, 10]), 0);
    expect(primed.foreignBurns).toEqual([{ at: 0, requests: 10 }]);

    // A `1:10,1:60,1:300,11:10800` (PoE1), `2,2,2,12` (PoE2), B `3,3,3,13` (PoE1), one own grant before each.
    const rounds = [
      { now: 700000, ip: [1, 1, 1, 11] },
      { now: 701000, ip: [2, 2, 2, 12] },
      { now: 702000, ip: [3, 3, 3, 13] },
    ] as const;
    rounds.forEach((round, i) => {
      const limiter = registry.limiterFor('id-a', 'acct-a', 'search');
      expect(limiter).toBe(primed);
      expect(primed.canGrant('click', round.now)).toBe(true);
      primed.settle(primed.hold(), round.now);
      const result = primed.learn(searchAnswer(i + 1, round.ip), round.now);
      expect(result).toMatchObject({ destroyed: 0, created: 0, burned: 0, requests: 0 });
    });

    expect(primed.foreignBurns).toEqual([{ at: 0, requests: 10 }]);
    expect(primed.foreignSpend).toBe(10);
    expect(primed.windows.map((w) => w.live(702000))).toEqual([3, 3, 3, 3, 13]);
  });

  it('a limiter is made on first use per identity and family and returned again after', () => {
    const made: string[] = [];
    const registry = createRegistry({
      create: (owner) => {
        made.push(
          owner.kind === 'account' ? `account:${owner.account}` : `${owner.id}:${owner.family}`,
        );
        return createFamilyLimiter({ family: owner.kind === 'account' ? 'history' : owner.family });
      },
    });

    const first = registry.limiterFor('id-a', null, 'fetch');
    expect(registry.limiterFor('id-a', null, 'fetch')).toBe(first);
    expect(registry.limiterFor('id-b', null, 'fetch')).not.toBe(first);
    expect(registry.limiterFor('id-a', null, 'search')).not.toBe(first);
    expect(made).toEqual(['id-a:fetch', 'id-b:fetch', 'id-a:search']);
  });

  it('history is one limiter per account shared by its identities and null without an account', () => {
    const registry = createRegistry();

    const a = registry.limiterFor('id-a', 'acct-1', 'history');
    const b = registry.limiterFor('id-b', 'acct-1', 'history');
    const other = registry.limiterFor('id-a', 'acct-2', 'history');

    expect(a).not.toBeNull();
    expect(b).toBe(a);
    expect(other).not.toBe(a);
    expect(a?.family).toBe('history');
    expect(registry.limiterFor('id-c', null, 'history')).toBeNull();
  });

  it('a gate only extends and blocks a grant until it ends', () => {
    const limiter = createFamilyLimiter({ family: 'search' });

    limiter.extendGate(60000);
    limiter.extendGate(30000);

    expect(limiter.gateUntil).toBe(60000);
    expect(limiter.gateLeftMs(20000)).toBe(40000);
    expect(limiter.canGrant('click', 59999)).toBe(false);
    expect(limiter.canGrant('click', 60000)).toBe(true);
  });

  it('a held slot freed before its resolution spends nothing, and a settled one stays spent', () => {
    const limiter = createFamilyLimiter({ family: 'cdn' });
    const freed = limiter.hold();
    expect(limiter.windows.map((w) => w.live(0))).toEqual([1, 1]);

    limiter.free(freed);
    expect(limiter.windows.map((w) => w.live(0))).toEqual([0, 0]);

    const kept = limiter.hold();
    limiter.settle(kept, 10);
    limiter.free(kept);
    expect(limiter.windows.map((w) => w.live(10))).toEqual([1, 1]);
    expect(limiter.windows.map((w) => w.releases())).toEqual([[1010], [60010]]);
  });

  it('spend counts grants per origin over the last 21600000 ms', () => {
    const limiter = createFamilyLimiter({ family: 'search' });

    limiter.recordSpend('overlay', 0);
    limiter.recordSpend('overlay', 1000);
    limiter.recordSpend('hub', 2000);

    expect(limiter.spend(2000)).toEqual(
      new Map([
        ['overlay', 2],
        ['hub', 1],
      ]),
    );
    expect(limiter.spend(21600000)).toEqual(
      new Map([
        ['overlay', 1],
        ['hub', 1],
      ]),
    );
    expect(limiter.spend(21602000)).toEqual(new Map());
  });
});
