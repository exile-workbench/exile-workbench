// @layer unit. A PoE2 run's market takes the ninja module's table first, else the fallback peer's with its
// warning, else refuses with the three sources named; with no fallback module the refusal names the ninja module alone.
import { LeagueIdSchema } from '@exile-workbench/contracts';
import {
  buildNinjaView,
  priceExchange,
  rateTableOf,
  toAgentRates,
  type FallbackRates,
  type RateTable,
} from '@exile-workbench/pricing';
import { describe, expect, it } from 'vitest';
import type { Peers } from '../../define-module.ts';
import { candidatesAnswer } from './candidates.ts';
import { marketFor } from './market.ts';

const LEAGUE = LeagueIdSchema.parse('Fate of the Vaal');
const SHA = 'e'.repeat(64);

const ninjaPeer = (): NonNullable<Peers['ninja']> => ({
  view: (league) =>
    buildNinjaView({
      league,
      newestRow: null,
      heldCurrency: null,
      enabled: true,
      storeReason: null,
      fill: { state: 'idle', waitMs: null },
      wallMs: 1,
    }),
  rateTableOf,
  priceExchange,
  toAgentRates,
  passAgeMs: () => null,
  uniquesAgeMs: () => null,
});

const digestTable = (): RateTable => ({
  rateOf: (currency) => (currency === 'chaos' ? 1 : 300),
  from: { source: 'cx-digest', downloadedMs: 1, bodySha256: SHA },
});

const ninjaTable = (): RateTable => ({
  rateOf: (currency) => (currency === 'chaos' ? 1 : 100),
  from: { source: 'archived', downloadedMs: 1, bodySha256: SHA, overviewId: 7 },
});

const peerOf = (rates: FallbackRates): NonNullable<Peers['ratesFallback']> => ({
  ratesOf: () => rates,
  ratesNow: async () => Promise.resolve(),
});

const none = (): FallbackRates => ({
  ok: false,
  digestWhy: 'no hour held yet',
  exchangeWhy: 'not read yet',
});

describe('the PoE2 market with the rates fallback (S37)', () => {
  it('prices off the fallback table with its warning when S8 has none (AC5, R10)', () => {
    const market = marketFor(
      {
        ninja: ninjaPeer(),
        ratesFallback: peerOf({ ok: true, table: digestTable(), warning: 'rates from the digest' }),
      },
      LEAGUE,
      'ladder',
    );
    expect(market.ok && market.value.rates?.from.source).toBe('cx-digest');
    expect(market.ok && market.value.warnings).toEqual([
      'rates from the digest (poe.ninja: no servable PoE2 overview of the league)',
    ]);
  });

  it('refuses naming all three sources when none has a table (AC8, R13)', () => {
    const market = marketFor(
      { ninja: ninjaPeer(), ratesFallback: peerOf(none()) },
      LEAGUE,
      'ladder',
    );
    expect(market).toEqual({
      ok: false,
      error:
        'no fresh poe2 rates (divine, exalted): poe.ninja: no servable PoE2 overview of the league; exchange digest: no hour held yet; trade exchange: not read yet',
    });
    const candidates = candidatesAnswer({ base: 'Ring', names: ['A'] }, LEAGUE, {
      ninja: ninjaPeer(),
      ratesFallback: peerOf(none()),
      rng: () => '0'.repeat(32),
    });
    expect(!candidates.ok && candidates.error.body.reason).toBe('no-rates');
  });

  it('never asks the fallback when poe.ninja prices the run, so such a run is no exchange demand (N2)', () => {
    const asked: string[] = [];
    const counting: NonNullable<Peers['ratesFallback']> = {
      ratesOf: (league) => {
        asked.push(league);
        return none();
      },
      ratesNow: async () => Promise.resolve(),
    };
    const ninja = { ...ninjaPeer(), rateTableOf: () => ninjaTable() };
    const market = marketFor({ ninja, ratesFallback: counting }, LEAGUE, 'ladder');
    const answer = candidatesAnswer({ base: 'Ring', names: ['A'] }, LEAGUE, {
      ninja,
      ratesFallback: counting,
      rng: () => '0'.repeat(32),
    });
    expect(market.ok && market.value.rates?.from.source).toBe('archived');
    expect(answer.ok && answer.value.ratesFrom.source).toBe('archived');
    expect(asked).toEqual([]);
  });

  it('carries the fallback warning on a unique-candidates answer (W1)', () => {
    const answer = candidatesAnswer({ base: 'Ring', names: ['A'] }, LEAGUE, {
      ninja: ninjaPeer(),
      ratesFallback: peerOf({ ok: true, table: digestTable(), warning: 'rates from the digest' }),
      rng: () => '0'.repeat(32),
    });
    expect(answer.ok && answer.value.ratesFrom.source).toBe('cx-digest');
    expect(answer.ok && answer.value.warnings).toContain(
      'rates from the digest (poe.ninja: no servable PoE2 overview of the league)',
    );
  });

  it('keeps the S8 wording with no rates-fallback module', () => {
    expect(marketFor({ ninja: ninjaPeer() }, LEAGUE, 'ladder')).toEqual({
      ok: false,
      error: 'no poe.ninja rates for the league yet',
    });
  });
});
