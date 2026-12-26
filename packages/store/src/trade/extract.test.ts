// @layer unit. S5 R11, data listing_snapshots: mod_lines order and shape, seller_online, flags.
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { parseJson } from '@exile-workbench/contracts';
import { extractListing, type ExtractedListing } from './extract.ts';

const entry = (item: object, account?: object): object => ({
  id: 'abc123',
  listing: {
    indexed: '2026-09-27T12:44:03Z',
    price: { type: '~b/o', amount: 1, currency: 'regal' },
    account: account ?? { name: 'Seller1#0001' },
  },
  item,
});

const extracted = (raw: object): ExtractedListing => {
  const row = extractListing(raw, 0);
  if (row === null) {
    throw new Error('the entry gave no row');
  }
  return row;
};

const parsed = (text: string): unknown => {
  const value = parseJson(text, z.unknown(), 'mod_lines');
  if (!value.ok) {
    throw new Error(value.error.schema);
  }
  return value.value;
};

const modLine = (description: string, hash: string, [name, tier]: [string, string]): object => ({
  description,
  hash,
  mods: [{ name, tier, level: 1 }],
});

describe('listing extract', () => {
  it('an item with explicitMods, runeMods and an unknown fooMods lists explicit, then rune, then fooMods with each mods name and tier', () => {
    const item = {
      fooMods: [modLine('foo text', 'stat.foo', ['Foo', 'F1'])],
      runeMods: [modLine('rune text', 'stat.rune', ['Rune', 'R2'])],
      explicitMods: [
        modLine('explicit one', 'stat.e1', ['First', 'P1']),
        modLine('explicit two', 'stat.e2', ['Second', 'S3']),
      ],
    };
    expect(parsed(extracted(entry(item)).mod_lines)).toEqual([
      {
        kind: 'explicit',
        hash: 'stat.e1',
        text: 'explicit one',
        mods: [{ name: 'First', tier: 'P1' }],
      },
      {
        kind: 'explicit',
        hash: 'stat.e2',
        text: 'explicit two',
        mods: [{ name: 'Second', tier: 'S3' }],
      },
      { kind: 'rune', hash: 'stat.rune', text: 'rune text', mods: [{ name: 'Rune', tier: 'R2' }] },
      { kind: 'foo', hash: 'stat.foo', text: 'foo text', mods: [{ name: 'Foo', tier: 'F1' }] },
    ]);
  });

  it('account.online as an object, null, false and absent gives seller_online 1, 0, 0 and NULL', () => {
    const online = (account: object): number | null => extracted(entry({}, account)).seller_online;
    expect([
      online({ name: 'a', online: { league: 'Rise of the Abyssal' } }),
      online({ name: 'a', online: null }),
      online({ name: 'a', online: false }),
      online({ name: 'a' }),
    ]).toEqual([1, 0, 0, null]);
  });

  it('flags are the sorted true members except identified and verified, a missing member is null, no *Mods gives []', () => {
    const row = extracted(
      entry({
        verified: true,
        identified: true,
        mutated: true,
        corrupted: true,
        duplicated: false,
      }),
    );
    expect(row.flags).toBe('["corrupted","mutated"]');
    expect(row.mod_lines).toBe('[]');
    expect(row.identified).toBe(1);
    expect(extracted(entry({})).flags).toBe('[]');
    expect(
      parsed(extracted(entry({ implicitMods: [{ description: 'bare' }, 'poe1 line'] })).mod_lines),
    ).toEqual([
      { kind: 'implicit', hash: null, text: 'bare', mods: null },
      { kind: 'implicit', hash: null, text: 'poe1 line', mods: null },
    ]);
  });

  it('listing.indexed parses to epoch ms in indexed_at, an absent, unparseable or non-string value gives NULL (TS-DATA-10)', () => {
    const indexedAt = (indexed: unknown): number | null => {
      const listing = indexed === undefined ? {} : { indexed };
      return extracted({ id: 'abc123', listing, item: {} }).indexed_at;
    };
    expect([
      indexedAt('2026-09-27T12:44:03Z'),
      indexedAt(undefined),
      indexedAt('not a time'),
      indexedAt(1_790_513_043_000),
    ]).toEqual([1_790_513_043_000, null, null, null]);
  });

  it('listing.indexed takes only ISO 8601 with Z or an offset: foo 1, a zone-less time and a date alone give NULL', () => {
    const indexedAt = (indexed: string): number | null =>
      extracted({ id: 'abc123', listing: { indexed }, item: {} }).indexed_at;
    expect([
      indexedAt('2026-09-27T14:44:03+02:00'),
      indexedAt('2026-09-27T12:44:03.000Z'),
      indexedAt('foo 1'),
      indexedAt('2026-09-27T12:44:03'),
      indexedAt('2026-09-27'),
    ]).toEqual([1_790_513_043_000, 1_790_513_043_000, null, null, null]);
  });

  it('a null entry or one without a string id gives no row', () => {
    expect(extractListing(null, 0)).toBeNull();
    expect(extractListing({ listing: {}, item: {} }, 1)).toBeNull();
  });
});
