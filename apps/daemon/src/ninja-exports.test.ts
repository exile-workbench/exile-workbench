// @layer unit. The S8 barrels (Task 20): every Seam name of Tasks 3 to 13 reaches the daemon by package name. S17 Task 10: its new names.
import * as contracts from '@exile-workbench/contracts';
import type {
  CoreGuard,
  NinjaPriceTableV1,
  NinjaStashOverview,
  NinjaType,
  NinjaUniqueLine,
  NinjaUniqueType,
} from '@exile-workbench/contracts';
import * as pricing from '@exile-workbench/pricing';
import type {
  AnswerFailure,
  Ee2BlobFailure,
  ExchangePart,
  ExchangeRefusal,
  NinjaView,
  RateTable,
  UniqueQuote,
} from '@exile-workbench/pricing';
import type { NinjaPassRow, NinjaStore } from '@exile-workbench/store';
import * as trade from '@exile-workbench/trade';
import * as workers from '@exile-workbench/workers';
import type {
  Cancel,
  Job,
  JobDeps,
  JobSpec,
  JobStatus,
  MonotonicClock,
  PresencePolicy,
  PresenceState,
  TickOutcome,
} from '@exile-workbench/workers';
import { describe, expect, expectTypeOf, it } from 'vitest';

/** The type names: tsc fails this file when one does not resolve. */
type SeamTypes = [
  AnswerFailure,
  ExchangePart,
  ExchangeRefusal,
  NinjaView,
  RateTable,
  NinjaPassRow,
  NinjaStore,
  Cancel,
  Job,
  JobDeps,
  JobSpec,
  JobStatus,
  MonotonicClock,
  PresencePolicy,
  PresenceState,
  TickOutcome,
  CoreGuard,
  NinjaPriceTableV1,
  NinjaStashOverview,
  NinjaType,
  NinjaUniqueLine,
  NinjaUniqueType,
  Ee2BlobFailure,
  UniqueQuote,
];

const pricingFunctions = (): Readonly<Record<string, unknown>> => ({
  ninjaExchangePath: pricing.ninjaExchangePath,
  checkAnswer: pricing.checkAnswer,
  newPass: pricing.newPass,
  nextType: pricing.nextType,
  recordAnswer: pricing.recordAnswer,
  recordFailure: pricing.recordFailure,
  missingTypes: pricing.missingTypes,
  pacingAllows: pricing.pacingAllows,
  applySpikeGuard: pricing.applySpikeGuard,
  derivePriceTable: pricing.derivePriceTable,
  spliceNinjaPass: pricing.spliceNinjaPass,
  buildNinjaView: pricing.buildNinjaView,
  rateTableOf: pricing.rateTableOf,
  chaosValueOf: pricing.chaosValueOf,
  refusalOfMissingView: pricing.refusalOfMissingView,
  lookupExchangeLine: pricing.lookupExchangeLine,
  priceExchange: pricing.priceExchange,
  toAgentRates: pricing.toAgentRates,
  createPassAge: pricing.createPassAge,
  guardCoreRates: pricing.guardCoreRates,
  isThinUniqueLine: pricing.isThinUniqueLine,
  uniqueQuote: pricing.uniqueQuote,
  ee2NamespaceMap: pricing.ee2NamespaceMap,
  ee2Blob: pricing.ee2Blob,
  isUniqueType: contracts.isUniqueType,
  upgradeTable: contracts.upgradeTable,
});

const workersFunctions = (): Readonly<Record<string, unknown>> => ({
  createJob: workers.createJob,
  firstWakeMs: workers.firstWakeMs,
  jitteredMs: workers.jitteredMs,
  nextBaseMs: workers.nextBaseMs,
  failuresAfter: workers.failuresAfter,
  presenceAllows: workers.presenceAllows,
});

describe('ninja exports', () => {
  it('every name of the Seams of Tasks 3 to 13 resolves by package name from @exile-workbench/pricing, /workers and /trade, and the NinjaStore and NinjaPassRow types from /store', () => {
    const named: Readonly<Record<string, unknown>> = {
      ...pricingFunctions(),
      ...workersFunctions(),
      // eslint-disable-next-line no-restricted-syntax -- the barrel test checks the export's type, it never sends
      createNinjaTransport: trade.createNinjaTransport,
    };
    for (const [name, value] of Object.entries(named)) {
      expect(typeof value, name).toBe('function');
    }
    expect(workers.STAND_DOWN_AFTER_FAILURES).toBe(3);
    expect(contracts.NINJA_TYPES).toHaveLength(23);
    expect(contracts.NINJA_UNIQUE_TYPES).toHaveLength(8);
    expect(contracts.NinjaStashOverviewSchema.safeParse({ lines: [] }).success).toBe(true);
    expectTypeOf<SeamTypes['length']>().toEqualTypeOf<24>();
  });
});
