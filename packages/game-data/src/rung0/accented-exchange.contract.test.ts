// @layer module. S19 AC14 (R13, E6, branch W): an accented lineage-gem record prices at 0 searches off a poe.ninja view whose lines hold its refName.
import { readFixture } from '@exile-workbench/config/testing';
import {
  CurrencyIdSchema,
  LeagueIdSchema,
  NINJA_EXCHANGE_TYPES,
  NinjaPriceTableSchema,
  parseJson,
} from '@exile-workbench/contracts';
import { buildNinjaView, priceExchange } from '@exile-workbench/pricing';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { readEe2Tables, readSupplement, withSupplement } from '../../build/supplement.ts';
import { readTradeTagRecords, tradeTagToRefName } from './trade-tags.ts';

// \u escapes, so no editor normalisation can change them.
const TAG = 'm\u00f3rrigans-insight';
const REF_NAME = "M\u00f3rrigan's Insight";
const WALL_MS = 1_791_756_000_000;

// The record verbatim from vendor/ee2 renderer/public/data/en/items.ndjson at 42a2b79f (icon dropped): EE2 aa52f640
// ("data update for 1.0") drops every GEM tradeTag, so the pinned table holds no accented trade tag any more (D-EE2-11).
const ITEMS =
  '{"name": "M\u00f3rrigan\'s Insight", "refName": "M\u00f3rrigan\'s Insight", "namespace": "GEM", "tags": [], "tradeTag": "m\u00f3rrigans-insight", "craftable": {"category": "Support Skill Gem"}, "w": 1, "h": 1, "gem": {"awakened": false, "transfigured": false}}';

describe('accented exchange', () => {
  // poe.ninja may write a name without its accents: pricing's lookup drops them, which is safe only while this holds.
  it('no two names of the PoE2 item table differ by accents alone, and the table has accented names', () => {
    const repo = fileURLToPath(new URL('../../../../', import.meta.url));
    const { items } = withSupplement(
      readEe2Tables(join(repo, 'vendor/ee2/renderer/public/data/en')),
      readSupplement(repo),
    );
    const names = new Set(
      items.split('\n').flatMap((row) => {
        const read = parseJson(row, z.looseObject({ refName: z.string() }), 'item');
        return read.ok ? [read.value.refName] : [];
      }),
    );
    const unaccented = (name: string): string => name.normalize('NFD').replace(/\p{M}/gu, '');
    const accented = [...names].filter((name) => unaccented(name) !== name);
    expect(accented).toContain(REF_NAME);
    expect(accented.filter((name) => names.has(unaccented(name)))).toEqual([]);
    expect(new Set(accented.map(unaccented)).size).toBe(accented.length);
  });

  it("an exchange record M\u00f3rrigan's Insight with tradeTag m\u00f3rrigans-insight prices at 0 searches on a ninja view whose lines hold that name", () => {
    const records = readTradeTagRecords(ITEMS, () => undefined);
    if (!records.ok) {
      throw new Error(records.error);
    }
    const tradeTag = CurrencyIdSchema.parse(TAG);
    const refName = tradeTagToRefName(records.value).get(tradeTag);
    expect(refName).toBe(REF_NAME);
    const record: Parameters<typeof priceExchange>[0] = {
      refName: refName ?? '',
      tradeTag,
      stackSize: null,
    };

    // The committed price table with every type read and one line of that name; byTradeId has no such key.
    const base = parseJson(
      readFixture('packages/contracts/fixtures/ninja/price-table.json'),
      NinjaPriceTableSchema,
      'NinjaPriceTable',
    );
    if (!base.ok) {
      throw new Error('the price table fixture does not parse');
    }
    const table = NinjaPriceTableSchema.parse({
      ...base.value,
      lines: {
        ...base.value.lines,
        [REF_NAME]: { type: 'LineageSupportGems', divines: 2, chaos: 20, thin: false },
      },
      readTypes: [...NINJA_EXCHANGE_TYPES],
    });
    const view = buildNinjaView({
      league: LeagueIdSchema.parse('Standard'),
      newestRow: { id: 7, firstDownloadMs: WALL_MS - 60_000, table },
      heldCurrency: null,
      enabled: true,
      storeReason: null,
      fill: { state: 'idle', waitMs: null },
      wallMs: WALL_MS,
    });

    const priced = priceExchange(record, view);

    expect(priced.ok && priced.value).toMatchObject({
      status: 'ok',
      price: { amount: 20, currency: 'chaos' },
      divine: 2,
      basis: 'exchange',
      spend: { searches: 0, fetches: 0 },
      comparables: 0,
    });
  });
});
