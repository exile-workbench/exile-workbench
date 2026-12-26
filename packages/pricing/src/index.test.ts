// @layer unit. The package's public surface: the names of S4's pipeline shape beside S8's ninja, S12b's market-watch and S18's grading names, and no fs, store or trade import in its source.
import { describe, expect, expectTypeOf, it } from 'vitest';
import * as pricing from './index.ts';

// Vite's static glob: the source text arrives as module imports, so the test needs no fs import (repo lint).
declare global {
  // lift-verified 2026-10-28 consistent-type-definitions fires without it
  // eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- ImportMeta merges only through an interface
  interface ImportMeta {
    glob: (
      patterns: string[],
      options: { query: '?raw'; import: 'default'; eager: true },
    ) => Record<string, string>;
  }
}

// The spec's pipeline shape (S4 "Shape of the pipeline"), the runtime names.
const PIPELINE = [
  'PRICING_RULES_VERSION',
  'MAX_SEARCHES',
  'rulesVersionOf',
  'anchorApplies',
  'anchorBelowQuorum',
  'assembleRun',
  'buildQuery',
  'candidatesRun',
  'dropKey',
  'dropOrder',
  'isIdentity',
  'isMine',
  'isPopulationSwap',
  'isTrash',
  'learnRung',
  'madFilter',
  'modeOf',
  'newRunState',
  'pickBestFloor',
  'preflight',
  'priceWalk',
  'provisionalOf',
  'pseudoReaderOf',
  'quantile',
  'relaxOrder',
  'runPricing',
  'rungKeyOf',
  'showPrice',
  'showUniquePrice',
  'softened',
  'summarise',
  'tierWeight',
  'valueKeyOf',
] as const;

// S8's poe.ninja names (S8 Task 20).
const NINJA = [
  'applySpikeGuard',
  'buildNinjaView',
  'chaosValueOf',
  'checkAnswer',
  'checkNewLeagueRate',
  'createPassAge',
  'derivePriceTable',
  'ee2Blob',
  'ee2NamespaceMap',
  'guardCoreRates',
  'independentRateOf',
  'isExaltedQuoted',
  'isThinUniqueLine',
  'lookupExchangeLine',
  'missingTypes',
  'newPass',
  'nextType',
  'ninjaExchangePath',
  'pacingAllows',
  'passLineState',
  'priceExchange',
  'rateTableOf',
  'rebaseRefusal',
  'recordAnswer',
  'recordFailure',
  'refusalOfMissingView',
  'spliceNinjaPass',
  'toAgentRates',
  'uniqueQuote',
] as const;

// S12b's market-watch names (the reprice queue, replay, vanish and verdict).
const MARKET_WATCH = [
  'REPRICE_WINDOW_MS',
  'assembleReplay',
  'canonicalModVector',
  'deferredUntilOf',
  'inAskCurrency',
  'maxReplaySearches',
  'nextCut',
  'pickSource',
  'queueOf',
  'repriceVerdict',
  'sendReplay',
  'vanishedOf',
] as const;

// S18's grading names (S18 Task 13).
const GRADING = [
  'GradeReportSchema',
  'TruthRuleSchema',
  'armOf',
  'buildReport',
  'checkRule',
  'harvestPairs',
  'ledgerPairs',
  'notePairs',
  'oldNotePairs',
  'parseOldCheck',
  'repeatPairs',
  'runStamp',
  'vanishPairs',
] as const;

// S23's PoE1 names (S23 Task 12): the policy seam and the PoE1 poe.ninja pass.
const POE1 = [
  'policyOf',
  'poe1NinjaIndexOf',
  'poe1PassAge',
  'poe1RatesOf',
  'priceExchangePoe1',
  'quotePoe1Ninja',
  'splitDense',
] as const;

// S37's rates fallback names (S37 R2-R6): the digest and exchange readers and their servable windows.
const RATES_FALLBACK = [
  'DIGEST_IDS',
  'DIGEST_SERVABLE_MS',
  'EXCHANGE_SERVABLE_MS',
  'MIN_EXCHANGE_OFFERS',
  'digestRatesOf',
  'exchangeRateOf',
  'fallbackRatesOf',
  'fallbackRatesStale',
  'runRatesOf',
] as const;

const SURFACE = [
  ...PIPELINE,
  ...NINJA,
  ...MARKET_WATCH,
  ...GRADING,
  ...POE1,
  ...RATES_FALLBACK,
] as const;

const FORBIDDEN =
  /from\s+['"](node:fs(\/promises)?|fs(\/promises)?|@exile-workbench\/(store|trade)(\/[^'"]*)?)['"]/;

// Every source file of the package except tests and test support, by path relative to src/.
const packageSources = (): Record<string, string> =>
  import.meta.glob(['./**/*.ts', '!./**/*.test.ts', '!./testing/**'], {
    query: '?raw',
    import: 'default',
    eager: true,
  });

describe('public surface', () => {
  it('exports exactly the pipeline shape names beside the ninja, market-watch, grading, PoE1 and rates fallback names', () => {
    const keys = Object.keys(pricing);

    expect(new Set(keys)).toEqual(new Set(SURFACE));
    expect(keys).toHaveLength(SURFACE.length);
  });

  it('exports the PoE1 types: LadderPolicy as policyOf answers it, Poe1TierTable and Poe1RequestBuilder as RunContext carries them', () => {
    expectTypeOf(pricing.policyOf).returns.toEqualTypeOf<pricing.LadderPolicy>();
    expectTypeOf<pricing.Poe1TierTable | null | undefined>().toEqualTypeOf<
      pricing.RunContext['poe1TierTable']
    >();
    expectTypeOf<pricing.Poe1RequestBuilder | undefined>().toEqualTypeOf<
      pricing.RunContext['poe1Request']
    >();
    expect(Object.keys(pricing)).not.toContain('LadderPolicy');
  });

  it('exports the Poe2TierTable type that RunContext.tierTable carries (S6 Task 2)', () => {
    // A type has no runtime key: tsc checks this line, the assertion keeps the test non-empty.
    expectTypeOf<pricing.Poe2TierTable | null>().toEqualTypeOf<pricing.RunContext['tierTable']>();
    expect(Object.keys(pricing)).not.toContain('Poe2TierTable');
  });

  it('imports none of fs, store or trade anywhere in the package source outside tests', () => {
    const sources = Object.entries(packageSources());
    const offenders = sources.filter(([, text]) => FORBIDDEN.test(text)).map(([path]) => path);

    expect(sources.length).toBeGreaterThan(50);
    expect(sources.map(([path]) => path)).toContain('./index.ts');
    expect(offenders).toEqual([]);
  });
});
