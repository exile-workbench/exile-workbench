// @layer unit. S11 R7, data: the table map holds every old table with its key, time and mode.
import { describe, expect, it } from 'vitest';
import { SKIPPED_TABLES, STASH_PAGE_SNAPSHOTS, TABLE_MAP, targetFor } from './tables.ts';

const APPEND = [
  'agent_price_items',
  'listing_snapshots',
  'merchant_sales',
  'price_checks',
  'suggest_steps',
  'poeninja_snapshots',
  'exchange_snapshots',
  'my_listing_reprices',
  'agent_searches',
  'agent_ninja_prices',
  'agent_characters',
  'agent_item_filters',
  'job_runs',
  'voyage_captures',
  'voyage_state',
  'build_gear_prices',
] as const;

describe('table map', () => {
  it("every table of the spec's data table is present with its key, time and mode, append exactly for the 16 identity tables the old code never updates, and my_listings comes before merchant_sales", () => {
    const names = TABLE_MAP.map((spec) => spec.table);
    expect(names).toHaveLength(35);
    expect(new Set(names).size).toBe(35);
    const appendTables = TABLE_MAP.filter((spec) => spec.mode === 'append').map(
      (spec) => spec.table,
    );
    const byName = (a: string, b: string): number => (a < b ? -1 : Number(a > b));
    expect(appendTables.toSorted(byName)).toStrictEqual([...APPEND].toSorted(byName));
    expect(
      TABLE_MAP.filter((spec) => spec.mode === 'append').every((spec) => spec.key.join() === 'id'),
    ).toBe(true);
    const of = (table: string): unknown => TABLE_MAP.find((spec) => spec.table === table);
    expect(of('agent_price_items')).toStrictEqual({
      table: 'agent_price_items',
      key: ['id'],
      time: 'created_at',
      mode: 'append',
      png: null,
      target: 'price_checks',
    });
    expect(of('my_listings')).toMatchObject({
      key: ['league', 'listing_id'],
      time: 'last_seen',
      mode: 'full',
      target: 'my_listings',
    });
    expect(of('merchant_sales')).toMatchObject({
      key: ['id'],
      time: 'first_seen',
      mode: 'append',
      target: 'merchant_sales',
    });
    expect(of('listing_snapshots')).toMatchObject({
      key: ['id'],
      time: 'ts',
      mode: 'append',
      target: 'listing_snapshots',
    });
    expect(of('vision_samples')).toMatchObject({ key: ['id'], mode: 'full', png: 'png' });
    expect(of('voyage_captures')).toMatchObject({ mode: 'append', png: 'png' });
    expect(of('mod_liquidity')).toMatchObject({
      key: ['league', 'category', 'stat_id'],
      time: 'updated_at',
      mode: 'full',
    });
    expect(of('item_mod_stats')).toMatchObject({
      key: ['item_uid', 'model_version', 'mod_ord', 'stat_ord'],
      time: null,
    });
    expect(of('price_check_comparables')).toMatchObject({
      key: ['check_id', 'league', 'listing_id'],
      time: null,
    });
    expect(of('rates')).toMatchObject({ key: ['ts', 'league', 'currency'], time: 'ts' });
    expect(
      TABLE_MAP.filter((spec) => spec.target !== null).map((spec) => spec.table),
    ).toStrictEqual(['agent_price_items', 'listing_snapshots', 'my_listings', 'merchant_sales']);
    expect(names.indexOf('my_listings')).toBeLessThan(names.indexOf('merchant_sales'));
    expect(SKIPPED_TABLES).toStrictEqual(['schemaversions']);
  });
});

describe('targets per game', () => {
  it('PoE1 adds stash_tabs and stash_snapshots to S11s targets, PoE2 keeps S11s, and a stash page holds 20 snapshots', () => {
    const targets = (game: 'poe1' | 'poe2'): readonly (readonly [string, string])[] =>
      TABLE_MAP.flatMap((spec) => {
        const target = targetFor(spec, game);
        return target === null ? [] : [[spec.table, target] as const];
      });
    expect(targets('poe2')).toStrictEqual([
      ['agent_price_items', 'price_checks'],
      ['listing_snapshots', 'listing_snapshots'],
      ['my_listings', 'my_listings'],
      ['merchant_sales', 'merchant_sales'],
    ]);
    expect(targets('poe1')).toStrictEqual([
      ...targets('poe2'),
      ['stash_tabs', 'stash_tabs'],
      ['stash_snapshots', 'stash_snapshots'],
    ]);
    expect(STASH_PAGE_SNAPSHOTS).toBe(20);
  });
});
