// @layer unit. S48 R45 / AC49: the stored prices of uniques by name, over a store that holds passes, and why there are none.
import { LeagueIdSchema, type LeagueId } from '@exile-workbench/contracts';
import type { NinjaPassRow, NinjaStore } from '@exile-workbench/store';
import { describe, expect, it } from 'vitest';
import { earlierRow } from './full-pass.testkit.ts';
import { uniquePricesOf } from './unique-prices.ts';

const LEAGUE = LeagueIdSchema.parse('Dawn');
const WALL_MS = 1_800_000_000_000;

const line = (variant: string, divines: number, more: object = {}) => ({
  ...{ type: 'UniqueWeapons', variant, divines, chaos: divines * 20 },
  ...{ listingCount: 7, thin: false, ...more },
});

/** A pass of `types` at 20 chaos and 400 exalted a divine, with these unique lines; `id` hours before the wall time. */
const passWith = (
  uniques: object,
  o: { readonly prices?: string; readonly types?: readonly string[]; readonly id?: number } = {},
): NinjaPassRow => {
  const { types = ['Currency', 'UniqueWeapons'], id = 1 } = o;
  const row = earlierRow({
    ...{ league: LEAGUE, id, divineChaos: 20, wallMs: WALL_MS, currencySha256: 'e'.repeat(64) },
  });
  const table = {
    ...{ v: 2, divineChaos: 20, exaltedPerDivine: 400, exaltedChaos: 0.05 },
    ...{ byTradeId: { chaos: 1, divine: 20, exalted: 0.05 }, lines: {} },
    ...{ readTypes: types, currencySha256: 'e'.repeat(64), uniques },
  };
  return {
    ...row,
    ...{ types: JSON.stringify(types), prices_v: 2, prices: o.prices ?? JSON.stringify(table) },
  };
};

/** A reader over these passes, the newest first. */
const readerOf = (
  passes: NinjaPassRow | readonly NinjaPassRow[],
  o: {
    readonly league?: LeagueId | null;
    readonly notBefore?: number;
    readonly varying?: string;
  } = {},
) => {
  const newest: NinjaStore['newest'] = (league, n) => ({
    ok: true,
    value: [passes]
      .flat()
      .filter((pass) => pass.league === league)
      .slice(0, n),
  });
  return uniquePricesOf({
    store: { newest },
    league: () => (o.league === undefined ? LEAGUE : o.league),
    notBeforeMs: () => o.notBefore ?? null,
    linesVary: (name) => name === o.varying,
  });
};

describe('uniquePricesOf', () => {
  it('answers the cheapest line of each name with its rates, count, thin mark and number of bases, null for a name with none', () => {
    const pass = passWith({
      Twin: [line('Runed Bow', 3), line('Bow', 0.5, { listingCount: 90 })],
      Rare: [line('Club', 40, { listingCount: null, thin: true })],
    });
    expect(readerOf(pass)('poe2', ['Twin', 'Rare', 'Nobody', 'constructor'])).toEqual({
      state: 'ready',
      league: LEAGUE,
      downloadedAtMs: pass.first_download_ms,
      prices: {
        Twin: { divines: 0.5, chaos: 10, exalted: 200, listings: 90, thin: false, bases: 2 },
        Rare: { divines: 40, chaos: 800, exalted: 16_000, listings: null, thin: true, bases: 1 },
        Nobody: null,
        constructor: null,
      },
    });
  });

  it('asked with a base, answers the line of that base, and marks a price of another base', () => {
    const pass = passWith({
      Twin: [line('Runed Bow', 3), line('Bow', 0.5)],
      Any: [{ ...line('', 2), variant: null }],
      Club: [line('Oak Club', 4)],
    });
    const read = (base: string) => {
      const answer = readerOf(pass)('poe2', ['Twin', 'Any', 'Club', 'Nobody'], base);
      return answer.state === 'ready'
        ? Object.values(answer.prices).map((p) => p && [p.divines, p.bases, p.offBase])
        : answer;
    };

    expect(read('Runed Bow')).toEqual([[3, 1, undefined], [2, 1, undefined], [4, 1, true], null]);
    expect(read('Great Bow')).toEqual([[0.5, 2, true], [2, 1, undefined], [4, 1, true], null]);
  });

  it('marks the price of a name whose lines vary from copy to copy, and no other', () => {
    const pass = passWith({ Prism: [line('Diamond', 0.003)], Club: [line('Club', 4)] });
    const read = readerOf(pass, { varying: 'Prism' })('poe2', ['Prism', 'Club', 'Nobody']);
    const marks =
      read.state === 'ready'
        ? Object.entries(read.prices).map(([name, p]) => [name, p && Object.hasOwn(p, 'linesVary')])
        : read;

    expect(marks).toEqual([
      ['Prism', true],
      ['Club', false],
      ['Nobody', null],
    ]);
    expect(read).toMatchObject({ prices: { Prism: { divines: 0.003, linesVary: true } } });
  });

  it('says why there are none: PoE1, no league, no pass, one from before the league, one that does not read', () => {
    const pass = passWith({});
    const other = LeagueIdSchema.parse('Dusk');
    const at = pass.first_download_ms;
    expect([
      readerOf(pass)('poe1', []),
      readerOf(pass, { league: null })('poe2', []),
      readerOf(pass, { league: other })('poe2', []),
      readerOf(pass, { notBefore: at + 1 })('poe2', []),
      readerOf(passWith({}, { prices: '{"v":2}' }))('poe2', []),
    ]).toEqual([
      { state: 'off', league: null },
      { state: 'no-league', league: null },
      { state: 'no-pass', league: other },
      { state: 'no-pass', league: LEAGUE },
      { state: 'unreadable', league: LEAGUE },
    ]);
    expect(readerOf(pass, { notBefore: at })('poe2', [])).toMatchObject({ state: 'ready' });
  });

  it('reads past a pass that asked no unique: the prices and their age are of the newest that did', () => {
    const fill = (id: number) => passWith({}, { id, types: ['Currency', 'Runes'] });
    const asked = passWith({ Club: [line('Club', 2)] }, { id: 3 });
    const older = passWith({ Club: [line('Club', 5)] }, { id: 4 });
    expect(readerOf([fill(1), fill(2), asked, older])('poe2', ['Club'])).toMatchObject({
      ...{ state: 'ready', downloadedAtMs: asked.first_download_ms },
      prices: { Club: { divines: 2 } },
    });
    expect(readerOf([fill(1), fill(2)])('poe2', ['Club'])).toEqual({
      ...{ state: 'no-pass', league: LEAGUE },
    });
    const notBefore = asked.first_download_ms + 1;
    expect(readerOf([fill(1), asked], { notBefore })('poe2', ['Club'])).toEqual({
      ...{ state: 'no-pass', league: LEAGUE },
    });
  });

  it('throws what the store refused, for the caller to log', () => {
    const read = uniquePricesOf({
      store: { newest: () => ({ ok: false, error: { code: 'store.read', detail: 'disk' } }) },
      league: () => LEAGUE,
      notBeforeMs: () => null,
      linesVary: () => false,
    });
    expect(() => read('poe2', [])).toThrow('the stored poe.ninja pass was not read');
  });
});
