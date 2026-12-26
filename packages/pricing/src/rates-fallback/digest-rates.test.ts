// @layer unit. S37 AC1, AC2 (R4): a league's rates off the real digest fixture, thin and foreign pairs left unread.
import { readFixture } from '@exile-workbench/config/testing';
import { CxDigestSchema, parseJson, type CxDigest } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { DIGEST_IDS, digestRatesOf } from './digest-rates.ts';

const fixture = (): CxDigest => {
  const parsed = parseJson(
    readFixture('packages/pricing/src/rates-fallback/fixtures/cx-digest-poe2.json'),
    CxDigestSchema,
    'cx-digest-poe2.json',
  );
  if (!parsed.ok) {
    throw new Error('the digest fixture does not parse');
  }
  return parsed.value;
};

const market = (pair: readonly [string, string], volumes: readonly [number, number]) => ({
  league: 'L',
  market_pair: [...pair],
  volume_traded: { [pair[0]]: volumes[0], [pair[1]]: volumes[1] },
});

describe('digestRatesOf (S37 R4)', () => {
  it('reads Standard off the volume-weighted divine/exalted and chaos/divine pairs (AC1)', () => {
    expect(digestRatesOf(fixture(), 'Standard')).toEqual({
      chaosPerDivine: 33031 / 5587,
      exaltedPerDivine: 68198 / 66,
    });
  });

  it('has no rates for Hardcore, whose divine/exalted pair traded 1 divine (AC1)', () => {
    expect(digestRatesOf(fixture(), 'Hardcore')).toBeNull();
  });

  it('has no rates for a league absent from the hour (AC1)', () => {
    expect(digestRatesOf(fixture(), 'Fate of the Vaal')).toBeNull();
  });

  it('reads a pair the same with the divine listed first or second (AC2)', () => {
    const { divine, exalted, chaos } = DIGEST_IDS;
    const chaosFirst = market([chaos, divine], [600, 100]);
    const divineFirst = market([divine, chaos], [100, 600]);
    const exaltedPair = market([divine, exalted], [10, 3000]);
    expect(digestRatesOf({ markets: [chaosFirst, exaltedPair] }, 'L')).toEqual(
      digestRatesOf({ markets: [divineFirst, exaltedPair] }, 'L'),
    );
    expect(digestRatesOf({ markets: [divineFirst, exaltedPair] }, 'L')).toEqual({
      chaosPerDivine: 6,
      exaltedPerDivine: 300,
    });
  });

  it('never reads a pair with a member outside the anchors, such as a greater chaos (AC2)', () => {
    const { divine, exalted } = DIGEST_IDS;
    const greaterChaos = market([`${DIGEST_IDS.chaos}2`, divine], [600, 100]);
    expect(
      digestRatesOf({ markets: [greaterChaos, market([divine, exalted], [10, 3000])] }, 'L'),
    ).toBeNull();
  });

  it('derives chaos per divine through the exalted when no chaos/divine pair traded', () => {
    const { divine, exalted, chaos } = DIGEST_IDS;
    const markets = [market([divine, exalted], [10, 3000]), market([exalted, chaos], [300, 30])];
    expect(digestRatesOf({ markets }, 'L')).toEqual({ chaosPerDivine: 30, exaltedPerDivine: 300 });
  });
});
