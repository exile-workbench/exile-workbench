// @layer unit. S1 R4 / AC4: every schema the index exports is listed below, and its family file checks its z.output against its declared type with SameType (common/type-equal.ts), so tsc fails on any difference.
import { readdirSync, readFileSync } from 'node:fs'; // eslint-disable-line no-restricted-imports, local/unit-layer-io -- a read only, AC4 scans the family sources for each schema's SameType line, sources are no fixtures for readFixture
import { join } from 'node:path';
import { describe, expect, expectTypeOf, it } from 'vitest';
import { z } from 'zod';
import * as contracts from './index.ts';
import type { ItemSummary, MyMarketItemsAnswer, SalesAnswer, SalesRow } from './index.ts';

const FAMILIES = [
  'common',
  'trade2',
  'trade',
  'price',
  'status',
  'bank',
  'agent',
  'ninja',
  'ninja-poe1',
  'error',
  'jobs',
  'hub',
  'market-watch',
  'settings',
  'logs',
  'sell',
  'economy',
  'stash',
  'cx',
] as const;

const squash = (text: string): string => text.replace(/\s+/g, ' ').trim();

// The type the export is annotated with: `z.ZodType<T>` gives T, a brand `$ZodBranded<base, 'X'>` gives X.
const annotatedType = (annotation: string): string => {
  const brand = /^z\.core\.\$ZodBranded<[^,]+, '(\w+)'>$/.exec(annotation);
  const plain = /^z\.ZodType<(.+)>$/.exec(annotation);
  return brand?.[1] ?? plain?.[1] ?? '';
};

/**
 * Each `export const XSchema` of the family sources, with whether its value is
 * `<raw> satisfies SameType<T, typeof <raw>>` where T is the very type the export is annotated with,
 * so a widened annotation (`z.ZodType<T & { extra }>`) fails here as well as in tsc.
 */
const familySchemas = (): Map<string, boolean> => {
  const found = new Map<string, boolean>();
  for (const family of FAMILIES) {
    const dir = join(import.meta.dirname, family);
    for (const file of readdirSync(dir).filter(
      (f) => f.endsWith('.ts') && !f.endsWith('.test.ts'),
    )) {
      const source = readFileSync(join(dir, file), 'utf8');
      const text = squash(source);
      for (const [, name] of source.matchAll(/^export const (\w+Schema)\b/gm)) {
        const line = new RegExp(
          String.raw`export const ${name}: (.+?) = (\w+) satisfies SameType< ?(.+?), typeof \2 ?>;`,
        ).exec(text);
        const annotation = line?.[1] ?? '';
        found.set(name ?? '', line !== null && annotatedType(annotation) === squash(line[3] ?? ''));
      }
    }
  }
  return found;
};

// Every schema the index exports: a new one fails the test until it is listed here and checked in its family file.
const CHECKED = [
  'ApiErrorSchema',
  'AgentBuildSchema',
  'AgentBuildsAnswerPartialSchema',
  'AgentBuildsAnswerSchema',
  'AgentBuildsQuerySchema',
  'AgentBuildsSummaryAnswerPartialSchema',
  'AgentBuildsSummaryAnswerSchema',
  'AgentBuildSiteAnswerSchema',
  'AgentBuildSiteQuerySchema',
  'AgentBuildSiteRefusalSchema',
  'AgentCharacterAnswerPartialSchema',
  'AgentCharacterAnswerSchema',
  'AgentCharacterPoe2AnswerPartialSchema',
  'AgentCharacterPoe2AnswerSchema',
  'AgentCharacterQuerySchema',
  'AgentCharactersAnswerPartialSchema',
  'AgentCharactersAnswerSchema',
  'AgentCharactersQuerySchema',
  'AgentItemFiltersAnswerPartialSchema',
  'AgentItemFiltersAnswerSchema',
  'AgentItemFiltersRequestPartialSchema',
  'AgentItemFiltersRequestSchema',
  'AgentNinjaPricesAnswerPartialSchema',
  'AgentNinjaPricesAnswerSchema',
  'AgentNinjaPricesPoe2AnswerPartialSchema',
  'AgentNinjaPricesPoe2AnswerSchema',
  'AgentNinjaPricesRequestPartialSchema',
  'AgentNinjaPricesRequestSchema',
  'AgentPriceItemAnswerPartialSchema',
  'AgentPriceItemAnswerPoe1PartialSchema',
  'AgentPriceItemAnswerPoe1Schema',
  'AgentPriceItemAnswerSchema',
  'AgentRatesPoe1AnswerPartialSchema',
  'AgentRatesPoe1AnswerSchema',
  'AgentStatusV1PartialSchema',
  'AgentStatusV1Schema',
  'AgentPriceItemRequestPartialSchema',
  'AgentPriceItemRequestSchema',
  'AgentPriceRefusalPartialSchema',
  'AgentPriceRefusalSchema',
  'AgentPriceStatusSchema',
  'AgentPurposeSchema',
  'AgentRatesAnswerPartialSchema',
  'AgentRatesAnswerSchema',
  'AgentRefusalPartialSchema',
  'AgentRefusalSchema',
  'AgentSearchAnswerPartialSchema',
  'AgentSearchAnswerSchema',
  'AgentSearchListingPartialSchema',
  'AgentSearchListingSchema',
  'AgentSearchRequestPartialSchema',
  'AgentSearchRequestSchema',
  'AskIdSchema',
  'BandSchema',
  'BankFamilyStatusSchema',
  'BankGrantAnswerSchema',
  'BankGrantRequestSchema',
  'BankIdentitiesAnswerSchema',
  'BankIncidentV1Schema',
  'BankObserveAnswerSchema',
  'BankObserveRequestSchema',
  'BankRouteRefusalSchema',
  'BankStatusSchema',
  'BusAuthFrameSchema',
  'BusFrameSchema',
  'ChaosPriceSchema',
  'ChaosSchema',
  'CurrencyIdSchema',
  'CxDigestSchema',
  'DaemonOriginSchema',
  'DaemonTokenSchema',
  'DaemonDownSchema',
  'DaemonUnavailableSchema',
  'DivineSchema',
  'EconomyAnswerSchema',
  'EconomyQuerySchema',
  'FamilySchema',
  'FloorAskSchema',
  'FloorSchema',
  'FloorSubsetSchema',
  'GamePresenceAnswerSchema',
  'GamePresenceRefusalSchema',
  'GamePresenceReportSchema',
  'GameSchema',
  'HubScreenSchema',
  'HubScreensAnswerSchema',
  'InfoBandSchema',
  'ItemHashSchema',
  'ItemSummarySchema',
  'JobRunAnswerSchema',
  'JobRunBodySchema',
  'JobRunRowSchema',
  'JobRunsAnswerSchema',
  'JobRunsQuerySchema',
  'JobStopAnswerSchema',
  'JobViewSchema',
  'JobsAnswerSchema',
  'LeagueChoiceAnswerSchema',
  'LeagueChoiceSchema',
  'LeagueWatchSchema',
  'LeagueWatchesSchema',
  'LeagueIdSchema',
  'ListingIdSchema',
  'LogDaysAnswerSchema',
  'LogLineSchema',
  'LogsAnswerSchema',
  'LogsQuerySchema',
  'LowerRollsSchema',
  'MoneySchema',
  'MyMarketAnswerSchema',
  'MyMarketItemsAnswerSchema',
  'NinjaExchangeOverviewSchema',
  'NinjaExchangeTypeSchema',
  'NinjaPoe1DenseSchema',
  'NinjaPassSchema',
  'NinjaPriceTableSchema',
  'NinjaStashOverviewSchema',
  'NinjaTypeSchema',
  'NinjaUniqueTypeSchema',
  'PriceAnswerSchema',
  'PriceBasisSchema',
  'PriceListingSchema',
  'PriceProgressSchema',
  'PriceRefusalReasonSchema',
  'PriceRefusalSchema',
  'PriceRequestSchema',
  'PriceRungSchema',
  'PriceRunSchema',
  'PriceStatusSchema',
  'PriceStepSchema',
  'ProvisionalShownSchema',
  'PoeLeaguesAnswerSchema',
  'PrioritySchema',
  'QueryIdSchema',
  'RatesFromSchema',
  'RatesSchema',
  'SalesAnswerSchema',
  'SalesRowSchema',
  'SettingsAnswerSchema',
  'SettingsPutAnswerSchema',
  'ShownSchema',
  'SpendSchema',
  'StackSchema',
  'StashItemsAnswerSchema',
  'StashSnapshotEventSchema',
  'StashSnapshotItemsAnswerSchema',
  'StashSnapshotsAnswerSchema',
  'StashTabsAnswerSchema',
  'StashTrackBodySchema',
  'StatusSchema',
  'StoreHealthSchema',
  'Trade2DataAnswerSchema',
  'Trade2ExchangeAnswerSchema',
  'Trade2FetchAnswerSchema',
  'Trade2HistoryAnswerSchema',
  'Trade2LeaguesAnswerSchema',
  'Trade2ListingSchema',
  'Trade2SearchAnswerSchema',
  'Trade2SearchBodySchema',
  'TradeAccountAnswerSchema',
  'TradeErrorBodySchema',
  'TradeStatusOptionSchema',
  'UniqueCandidatesSchema',
  'WorkerRowSchema',
] as const;

describe('contracts index', () => {
  it('every exported schema is listed and its family file checks it with SameType', () => {
    const exported: readonly [string, unknown][] = Object.entries(contracts);
    const schemas = exported.filter(([, value]) => value instanceof z.ZodType);
    expect(new Set(schemas.map(([name]) => name))).toEqual(new Set(CHECKED));
    expect(schemas).toHaveLength(CHECKED.length);
    const inFamilies = familySchemas();
    expect(new Set(inFamilies.keys())).toEqual(new Set(CHECKED));
    const unchecked = [...inFamilies].filter(([, checked]) => !checked).map(([name]) => name);
    expect(unchecked).toEqual([]);
  });
});

describe('contracts barrel', () => {
  it('SalesAnswerSchema, SalesRowSchema, ItemSummarySchema, MyMarketItemsAnswerSchema and itemSummaryOf resolve from the barrel with their types', () => {
    expect(contracts.SalesAnswerSchema).toBeInstanceOf(z.ZodType);
    expect(contracts.SalesRowSchema).toBeInstanceOf(z.ZodType);
    expect(contracts.ItemSummarySchema).toBeInstanceOf(z.ZodType);
    expect(contracts.MyMarketItemsAnswerSchema).toBeInstanceOf(z.ZodType);
    const summary: ItemSummary = contracts.itemSummaryOf(
      { name: 'Grim Bite', typeLine: 'Ultimate Leather' },
      'fallback',
    );
    expect(summary).toEqual({ label: 'Grim Bite', sub: 'Ultimate Leather', mods: [] });
    expectTypeOf(contracts.SalesAnswerSchema).toEqualTypeOf<z.ZodType<SalesAnswer>>();
    expectTypeOf(contracts.SalesRowSchema).toEqualTypeOf<z.ZodType<SalesRow>>();
    expectTypeOf(contracts.ItemSummarySchema).toEqualTypeOf<z.ZodType<ItemSummary>>();
    expectTypeOf(contracts.MyMarketItemsAnswerSchema).toEqualTypeOf<
      z.ZodType<MyMarketItemsAnswer>
    >();
  });
});
