// @layer unit. S28 R4a, S1 R10: every committed PoE1 listing row carries placeholders where a seller typed a name: the
// account, the character and the stash tab.
import { readFixture } from '@exile-workbench/config/testing';
import { parseJson } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';

const DIR = 'packages/game-data/test/fixtures/poe1/listings';

const NAMES = readFixture(`${DIR}/SOURCE.md`)
  .split('\n')
  .flatMap((line) => /^\| ([a-z-]+) \| `/.exec(line)?.[1] ?? []);

const ListingSchema = z.looseObject({
  listing: z.looseObject({
    account: z.looseObject({
      name: z.string(),
      lastCharacterName: z.string().exactOptional(),
    }),
    stash: z.looseObject({ name: z.string() }).exactOptional(),
  }),
});

describe('PoE1 listing fixtures', () => {
  it('no row names a seller: the account reads Seller<N>#<4 digits>, the character Seller<N>Char, the stash tab fixture stash', () => {
    expect(NAMES).toHaveLength(39);
    const names = NAMES.map((name) => {
      const row = parseJson(readFixture(`${DIR}/${name}.fetch.json`), ListingSchema, name);
      if (!row.ok) {
        throw new Error(name);
      }
      const { account, stash } = row.value.listing;
      return [account.name, account.lastCharacterName ?? null, stash?.name ?? null];
    });
    for (const [account, character, stash] of names) {
      expect(account).toMatch(/^Seller\d+#\d{4}$/);
      expect([character, stash]).toEqual([
        character === null ? null : `${(account ?? '').replace(/#\d{4}$/, '')}Char`,
        'fixture stash',
      ]);
    }
  });
});
