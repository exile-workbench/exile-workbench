// @layer unit. The own-accounts key of the price cache (S12a R29, AC30): membership only, order, duplicates and empty names do not move it.
import { describe, expect, it } from 'vitest';
import { ownAccountsKey } from './cache-key.ts';

describe('own accounts key', () => {
  it('B#2 A#1, A#1 B#2 A#1 empty and A#1 B#2 give one key, the empty list and the list of one empty name give one other key, and the key is 64 lower-hex characters', () => {
    const key = ownAccountsKey(['B#2', 'A#1']);
    expect(ownAccountsKey(['A#1', 'B#2', 'A#1', ''])).toBe(key);
    expect(ownAccountsKey(['A#1', 'B#2'])).toBe(key);

    const none = ownAccountsKey([]);
    expect(ownAccountsKey([''])).toBe(none);
    expect(none).not.toBe(key);

    expect(key).toMatch(/^[0-9a-f]{64}$/);
    expect(none).toMatch(/^[0-9a-f]{64}$/);
    // The ordinal order, never a locale one: 'a' and 'B' sort by code unit.
    expect(ownAccountsKey(['a', 'B'])).toBe(ownAccountsKey(['B', 'a']));
    expect(ownAccountsKey(['a'])).not.toBe(ownAccountsKey(['A']));
  });
});
