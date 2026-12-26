// @layer unit. The family limiter (R5, R6): a slot held across a resync that creates windows is counted in them.
import { describe, expect, it } from 'vitest';
import { createFamilyLimiter } from './family-limiter.ts';
import { parseRateHeaders } from './headers.ts';

describe('family limiter', () => {
  it('a slot held on the cold seed, then an answer creating Account 3:5 with state 2, settles into the new window: live is 3', () => {
    const limiter = createFamilyLimiter({ family: 'search' });
    const slots = limiter.hold();
    const parsed = parseRateHeaders(
      {
        'X-Rate-Limit-Rules': 'Account',
        'X-Rate-Limit-Account': '3:5:60',
        'X-Rate-Limit-Account-State': '2:5:0',
      },
      200,
    );
    if (parsed === null) {
      throw new Error('the headers parse');
    }
    limiter.learn(parsed, 100);
    expect(limiter.windows.map((w) => w.live(100))).toEqual([3]);
    limiter.settle(slots, 105);
    expect(limiter.windows.map((w) => w.live(105))).toEqual([3]);
    expect(limiter.windows[0]?.pending()).toBe(0);
  });

  it('a held slot freed after a resync that created windows leaves only the server count', () => {
    const limiter = createFamilyLimiter({ family: 'search' });
    const slots = limiter.hold();
    const parsed = parseRateHeaders(
      {
        'X-Rate-Limit-Rules': 'Account',
        'X-Rate-Limit-Account': '3:5:60',
        'X-Rate-Limit-Account-State': '2:5:0',
      },
      200,
    );
    if (parsed === null) {
      throw new Error('the headers parse');
    }
    limiter.learn(parsed, 100);
    limiter.free(slots);
    expect(limiter.windows.map((w) => w.live(105))).toEqual([2]);
  });
});
