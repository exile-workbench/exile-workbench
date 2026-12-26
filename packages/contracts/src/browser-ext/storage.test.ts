// @layer unit. S32 data, R7, R8: the stored pairing holds exactly a 127.0.0.1 origin and a 64-hex token, the pending one adds a safe-integer expiresAt, the leagues exactly two strings; any other host, an extra member or a missing one refuses. S33 R10: the settings fall back per member and drop an unknown key.
import { describe, expect, it } from 'vitest';
import {
  StoredLeagueListsSchema,
  StoredLeaguesSchema,
  StoredPairingSchema,
  StoredPendingPairingSchema,
  StoredSettingsSchema,
} from './storage.ts';

const TOKEN = 'ab'.repeat(32);
const PAIRING = { origin: 'http://127.0.0.1:17860', token: TOKEN } as const;

describe('stored shapes', () => {
  it('a 127.0.0.1 origin with a 64-hex token parses; localhost, https, an upper-case or short token, an extra or a missing member refuses', () => {
    expect(StoredPairingSchema.safeParse(PAIRING).success).toBe(true);
    for (const bad of [
      { ...PAIRING, origin: 'http://localhost:17860' },
      { ...PAIRING, origin: 'https://127.0.0.1:17860' },
      { ...PAIRING, origin: 'http://127.0.0.1' },
      { ...PAIRING, token: TOKEN.toUpperCase() },
      { ...PAIRING, token: 'ab' },
      { ...PAIRING, extra: 1 },
      { origin: PAIRING.origin },
      null,
      [],
    ]) {
      expect(StoredPairingSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
  });

  it('a pending pairing needs an integer expiresAt; the leagues exactly two strings', () => {
    expect(StoredPendingPairingSchema.safeParse({ ...PAIRING, expiresAt: 120_000 }).success).toBe(
      true,
    );
    expect(StoredPendingPairingSchema.safeParse({ ...PAIRING, expiresAt: 1.5 }).success).toBe(
      false,
    );
    expect(StoredPendingPairingSchema.safeParse(PAIRING).success).toBe(false);
    expect(StoredLeaguesSchema.safeParse({ poe1: '', poe2: 'Standard' }).success).toBe(true);
    expect(StoredLeaguesSchema.safeParse({ poe1: '', poe2: 1 }).success).toBe(false);
    expect(StoredLeaguesSchema.safeParse({ poe1: '', poe2: '', x: '' }).success).toBe(false);
  });

  it('the league lists hold the time they were asked and league names; an extra or missing member or a name that is no league refuses', () => {
    const lists = { askedAtMs: 1, poe1: ['Covens'], poe2: [] };
    const accepts = (v: unknown): boolean => StoredLeagueListsSchema.safeParse(v).success;
    expect(accepts(lists)).toBe(true);
    expect(accepts({ ...lists, poe1: ['a/b'] })).toBe(false);
    expect(accepts({ ...lists, x: 1 })).toBe(false);
    expect(accepts({ poe1: [], poe2: [] })).toBe(false);
  });

  it('the settings read a wrong-typed or unknown-option member as its default, keep a valid one, drop an unknown key and refuse a non-object', () => {
    const parsed = StoredSettingsSchema.safeParse({
      listingMode: 3,
      listedRecency: '1week',
      magicBaseType: 'some',
      autoExpandFilters: false,
      foo: 'x',
    });

    expect(parsed.data).toEqual({
      clickBind: 'mouse1',
      listingMode: 'securable',
      listedRecency: '1week',
      searchMode: 'and',
      useItemValues: true,
      matchCorrupted: true,
      matchInfluence: true,
      matchFractured: false,
      rarityNonUnique: true,
      magicBaseType: 'flasks',
      minLinks: true,
      minItemLevel: false,
      minQuality: false,
      autoExpandFilters: false,
    });
    expect(StoredSettingsSchema.safeParse(null).success).toBe(false);
    expect(StoredSettingsSchema.safeParse([]).success).toBe(false);
  });
});
