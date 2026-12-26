// @layer unit. S8 Task 8 (R21-R24, AC23-AC26): the exchange line of a record, or why there is none.
import { readFixture } from '@exile-workbench/config/testing';
import {
  CurrencyIdSchema,
  LeagueIdSchema,
  NINJA_EXCHANGE_TYPES,
  NinjaExchangeOverviewSchema,
  NinjaPriceTableSchema,
  parseJson,
  type NinjaExchangeOverview,
  type NinjaExchangeType,
  type NinjaPriceTable,
} from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { derivePriceTable } from './derive.ts';
import { lookupExchangeLine, passLineState } from './lookup.ts';
import type { NinjaView } from './types.ts';
import { buildNinjaView } from './view.ts';

const FIXTURES = 'packages/pricing/src/ninja/fixtures/';
// sha256 of the Currency fixture's bytes (PROVENANCE.md).
const CURRENCY_SHA256 = 'e36aedc27fe80e8dd151923d12b4422ad8a89b23d4938d9cf3e097f64f2c02e1';
const LEAGUE = LeagueIdSchema.parse('Forbidden Rites');
const WALL_MS = 1_800_000_000_000;
const ALCH = CurrencyIdSchema.parse('alch');

const overviewOf = (file: string): NinjaExchangeOverview => {
  const parsed = parseJson(
    readFixture(`${FIXTURES}${file}`),
    NinjaExchangeOverviewSchema,
    'NinjaExchangeOverview',
  );
  if (!parsed.ok) {
    throw new Error(`${file} does not parse`);
  }
  return parsed.value;
};

/** The recorded Currency and UncutGems overviews, every other type read as a valid empty overview (R7). */
const bodyOf = (type: NinjaExchangeType): NinjaExchangeOverview => {
  if (type === 'Currency') {
    return overviewOf('poe2-exchange-currency.json');
  }
  return type === 'UncutGems' ? overviewOf('poe2-exchange-uncut-gems.json') : { lines: [] };
};

const tableOf = (types: readonly NinjaExchangeType[]): NinjaPriceTable =>
  derivePriceTable({
    bodies: types.map((type) => ({ type, overview: bodyOf(type) })),
    currencySha256: CURRENCY_SHA256,
    tradeTagToRefName: new Map([[ALCH, 'Orb of Alchemy']]),
    history: [],
  });

const archived = (table: NinjaPriceTable): NinjaView =>
  buildNinjaView({
    league: LEAGUE,
    newestRow: { id: 41, firstDownloadMs: WALL_MS - 1000, table },
    heldCurrency: null,
    enabled: true,
    storeReason: null,
    fill: { state: 'idle', waitMs: null },
    wallMs: WALL_MS,
  });

const held = (table: NinjaPriceTable): NinjaView =>
  buildNinjaView({
    league: LEAGUE,
    newestRow: null,
    heldCurrency: { downloadedMs: WALL_MS - 1000, table },
    enabled: true,
    storeReason: null,
    fill: { state: 'under-way', waitMs: 20_000 },
    wallMs: WALL_MS,
  });

const record = (refName: string, tradeTag: string | null = null) => ({
  refName,
  tradeTag: tradeTag === null ? null : CurrencyIdSchema.parse(tradeTag),
});

describe('lookup', () => {
  it('a view with exaltedChaos 0 refuses no-rates with missing exalted', () => {
    const table = tableOf(NINJA_EXCHANGE_TYPES);
    expect(
      lookupExchangeLine(record('Orb of Alchemy'), archived({ ...table, exaltedChaos: 0 })),
    ).toEqual({
      ok: false,
      error: {
        reason: 'no-rates',
        missing: ['exalted'],
        text: 'no fresh poe2 rates (exalted): no servable PoE2 overview of the league',
      },
    });
    const none = lookupExchangeLine(
      record('Orb of Alchemy'),
      archived({ ...table, divineChaos: Number.NaN, exaltedChaos: -1 }),
    );
    expect(!none.ok && none.error).toMatchObject({
      reason: 'no-rates',
      missing: ['divine', 'exalted'],
    });
    // A missing view refuses as refusalOfMissingView words it.
    const missing = buildNinjaView({
      league: LEAGUE,
      newestRow: null,
      heldCurrency: null,
      enabled: true,
      storeReason: 'connection refused',
      fill: { state: 'idle', waitMs: null },
      wallMs: WALL_MS,
    });
    expect(lookupExchangeLine(record('Orb of Alchemy'), missing)).toEqual({
      ok: false,
      error: {
        reason: 'store-unavailable',
        text: 'the poe2 archive is unavailable: connection refused',
      },
    });
  });

  it('tradeTag chaos answers 1 not thin whatever lines say, and an unnamed refName with tradeTag alch answers byTradeId.alch', () => {
    const table = tableOf(NINJA_EXCHANGE_TYPES);
    const thinChaos = {
      ...table,
      lines: {
        ...table.lines,
        'Chaos Orb': { type: 'Currency', divines: 2, chaos: 21.34, thin: true },
      },
    } satisfies NinjaPriceTable;
    expect(lookupExchangeLine(record('Chaos Orb', 'chaos'), archived(thinChaos))).toEqual({
      ok: true,
      value: { hit: { chaos: 1, thin: false } },
    });
    expect(lookupExchangeLine(record('Divine Orb', 'divine'), archived(table))).toEqual({
      ok: true,
      value: { hit: { chaos: table.divineChaos, thin: false } },
    });
    expect(lookupExchangeLine(record('Exalted Orb', 'exalted'), archived(table))).toEqual({
      ok: true,
      value: { hit: { chaos: table.exaltedChaos, thin: false } },
    });

    const alch = new Map(Object.entries(table.byTradeId)).get('alch');
    expect(alch).toBeGreaterThan(0);
    expect(lookupExchangeLine(record('Not A Line', 'alch'), archived(table))).toEqual({
      ok: true,
      value: { hit: { chaos: alch, thin: false } },
    });
    // The line of refName wins over byTradeId, and carries its thin flag.
    const named = table.lines['Uncut Skill Gem (Level 7)'];
    expect(named).toBeDefined();
    expect(
      lookupExchangeLine(record('Uncut Skill Gem (Level 7)', 'alch'), archived(table)),
    ).toEqual({
      ok: true,
      value: { hit: { chaos: named?.chaos, thin: named?.thin } },
    });
    // An inherited name is never a line.
    expect(lookupExchangeLine(record('constructor'), archived(table))).toMatchObject({
      ok: true,
      value: { hit: null },
    });
  });

  it('a held view with no line refuses no-exchange-prices naming the 14 types and the first-pass suffix', () => {
    const others = NINJA_EXCHANGE_TYPES.filter((t) => t !== 'Currency');
    expect(
      lookupExchangeLine(record('Uncut Skill Gem (Level 7)'), held(tableOf(['Currency']))),
    ).toEqual({
      ok: false,
      error: {
        reason: 'no-exchange-prices',
        types: others,
        downloading: true,
        text: 'no poe.ninja Fragments, Abyss, UncutGems, LineageSupportGems, Essences, SoulCores, Idols, Runes, Ritual, Expedition, Delirium, Breach, Verisium, Forgemarks overview in the newest poe2 pass: the first PoE2 pass is still downloading',
      },
    });
    // An archived pass that read fewer types names them, with no suffix.
    expect(
      lookupExchangeLine(record('Not A Line'), archived(tableOf(['Currency', 'UncutGems']))),
    ).toMatchObject({
      ok: false,
      error: { reason: 'no-exchange-prices', downloading: false },
    });
    const partial = lookupExchangeLine(
      record('Not A Line'),
      archived(tableOf(['Currency', 'UncutGems'])),
    );
    expect(!partial.ok && partial.error.text).toMatch(
      /^no poe\.ninja Fragments, Abyss, LineageSupportGems,.* overview in the newest poe2 pass$/,
    );
  });

  // S19 D18 (14.12.2026).
  it('a name is a line, a thin line, none, or what an unfinished pass cannot say: downloading while it comes, incomplete when a type was given up or no pass is servable', () => {
    const table = tableOf(NINJA_EXCHANGE_TYPES);
    const [named = '', line] = Object.entries(table.lines)[0] ?? [];
    const thin = { ...table, lines: { [named]: { ...line, thin: true } } };
    const fat = { ...table, lines: { [named]: { ...line, thin: false } } };
    const parsed = (raw: object): NinjaView => archived(NinjaPriceTableSchema.parse(raw));
    expect(passLineState(parsed(fat), named)).toBe('line');
    expect(passLineState(parsed(thin), named)).toBe('thin');
    expect(passLineState(archived(table), 'Not A Line')).toBe('none');
    expect(passLineState(archived(table), 'constructor')).toBe('none');
    expect(passLineState(held(tableOf(['Currency'])), 'Not A Line')).toBe('downloading');
    expect(passLineState(archived(tableOf(['Currency'])), 'Not A Line')).toBe('incomplete');

    const none = (fill: 'idle' | 'under-way'): NinjaView =>
      buildNinjaView({
        league: LEAGUE,
        // A pass of three hours is not read, whatever line it has.
        newestRow: { id: 41, firstDownloadMs: WALL_MS - 10_800_000, table },
        heldCurrency: null,
        enabled: true,
        storeReason: null,
        fill: { state: fill, waitMs: null },
        wallMs: WALL_MS,
      });
    expect(passLineState(none('under-way'), named)).toBe('downloading');
    expect(passLineState(none('idle'), named)).toBe('incomplete');
  });

  it("an accented name finds its line written without accents, and its own spelling first: Oisín's Oath", () => {
    const table = tableOf(NINJA_EXCHANGE_TYPES);
    const line = { type: 'LineageSupportGems', divines: 1, chaos: 100, thin: false };
    const viewOf = (lines: object): NinjaView =>
      archived(NinjaPriceTableSchema.parse({ ...table, lines }));
    const plain = viewOf({ "Oisin's Oath": line });
    expect(lookupExchangeLine(record("Oisín's Oath"), plain)).toEqual({
      ok: true,
      value: { hit: { chaos: 100, thin: false } },
    });
    expect(passLineState(plain, "Oisín's Oath")).toBe('line');
    const both = viewOf({ "Oisin's Oath": line, "Oisín's Oath": { ...line, chaos: 7 } });
    expect(lookupExchangeLine(record("Oisín's Oath"), both)).toMatchObject({
      value: { hit: { chaos: 7 } },
    });
  });

  it('every type readable and no line is no-market with the one warning for Uncut Skill Gem (Level 13)', () => {
    expect(
      lookupExchangeLine(
        record('Uncut Skill Gem (Level 13)'),
        archived(tableOf(NINJA_EXCHANGE_TYPES)),
      ),
    ).toEqual({
      ok: true,
      value: {
        hit: null,
        warning: 'poe.ninja lists no Uncut Skill Gem (Level 13) in its newest PoE2 prices',
      },
    });
  });
});
