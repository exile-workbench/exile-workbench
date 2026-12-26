// @layer unit. S37 AC16 (R11, 10.12.2026): a new league's poe.ninja exalted per divine, while the core guard has fewer than 3
// earlier passes, against the rates fallback's independent rate of the same league.
import { NinjaPriceTableSchema, type NinjaPriceTable } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { fallbackRatesOf } from '../rates-fallback/fallback.ts';
import { checkNewLeagueRate, independentRateOf } from './new-league-check.ts';
import { rebasedWarning } from './rebase.ts';

const LEAGUE = 'Dawn of the Hunt';

/** An earlier row's table at an exalted per divine, the only number the check reads. */
const row = (exaltedPerDivine: number): NinjaPriceTable =>
  NinjaPriceTableSchema.parse({
    v: 2,
    divineChaos: 10,
    exaltedPerDivine,
    exaltedChaos: 10 / exaltedPerDivine,
    byTradeId: { chaos: 1, divine: 10, exalted: 10 / exaltedPerDivine },
    lines: {},
    readTypes: ['Currency'],
    currencySha256: 'e'.repeat(64),
    uniques: {},
  });

const independent = (exaltedPerDivine: number) => () => exaltedPerDivine;

const check = (o: {
  readonly exaltedPerDivine: number;
  readonly history?: readonly (NinjaPriceTable | null)[];
  readonly independent: () => number | null;
}) =>
  checkNewLeagueRate({
    league: LEAGUE,
    exaltedPerDivine: o.exaltedPerDivine,
    history: o.history ?? [],
    independent: o.independent,
  });

describe('new league rate check', () => {
  it('A1: a first pass 3x over or 3x under the independent rate is refused with the named reason', () => {
    for (const ninja of [300, 33.4]) {
      const answer = check({ exaltedPerDivine: ninja, independent: independent(100) });
      expect(answer.kind).toBe('refused');
      expect(answer).toMatchObject({
        why: `poe.ninja's ${String(ninja)} exalted per divine for ${LEAGUE} is more than 2x off the independent 100 (GGG's digest or the trade exchange), with 0 earlier updates`,
      });
    }
  });

  it('a pass within 2x either way agrees, the bound itself included', () => {
    expect(check({ exaltedPerDivine: 200, independent: independent(100) })).toEqual({
      kind: 'agrees',
    });
    expect(check({ exaltedPerDivine: 50, independent: independent(100) })).toEqual({
      kind: 'agrees',
    });
    expect(check({ exaltedPerDivine: 201, independent: independent(100) }).kind).toBe('refused');
  });

  it('A2: a non-finite, zero or negative rate on either side is no agreement: unconfirmed', () => {
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, 0, -100]) {
      expect(check({ exaltedPerDivine: 100, independent: independent(bad) })).toEqual({
        kind: 'unconfirmed',
        earlierPasses: 0,
      });
      expect(check({ exaltedPerDivine: bad, independent: independent(100) })).toEqual({
        kind: 'unconfirmed',
        earlierPasses: 0,
      });
    }
  });

  it('A3: no independent rate is unconfirmed', () => {
    expect(check({ exaltedPerDivine: 300, independent: () => null })).toEqual({
      kind: 'unconfirmed',
      earlierPasses: 0,
    });
  });

  it('A4: from 3 earlier passes on the check does not run and the independent rate is never read', () => {
    let reads = 0;
    const counted = () => {
      reads += 1;
      return 100;
    };
    const history = [row(300), row(300), row(300)];
    expect(check({ exaltedPerDivine: 300, history, independent: counted })).toEqual({
      kind: 'settled',
    });
    expect(reads).toBe(0);
  });

  it('counts earlier passes as the core guard does: an unread row or a bad rate is no pass', () => {
    const history = [row(100), null, row(100)];
    expect(check({ exaltedPerDivine: 300, history, independent: () => null })).toEqual({
      kind: 'unconfirmed',
      earlierPasses: 2,
    });
    expect(check({ exaltedPerDivine: 300, history, independent: independent(100) })).toMatchObject({
      kind: 'refused',
    });
  });
});

describe('independent rate of the rates fallback', () => {
  const WALL_MS = 1_800_000_000_000;
  /** The fallback's own derivation over a live exchange read: 1915 exalted per divine, 0.05 chaos per exalted. */
  const served = (exaltedPerDivine: number | null) =>
    fallbackRatesOf(
      {
        digest: null,
        exchange: {
          kind: 'read',
          league: LEAGUE,
          downloadedMs: WALL_MS,
          bodySha256: 'a'.repeat(64),
          exaltedPerDivine: { rate: exaltedPerDivine, kept: 6 },
          chaosPerExalted: { rate: 0.05, kept: 6 },
        },
      },
      LEAGUE,
      WALL_MS + 1000,
    );

  it('reads 1915 exalted per divine from a fallback table at 1915, never its inverse', () => {
    expect(independentRateOf(served(1915))).toBeCloseTo(1915, 9);
  });

  it('none when the fallback serves nothing for the league', () => {
    expect(independentRateOf(served(null))).toBeNull();
    expect(
      independentRateOf(fallbackRatesOf({ digest: null, exchange: null }, LEAGUE, WALL_MS)),
    ).toBeNull();
  });
});
describe('unconfirmed warning', () => {
  it('a table marked unconfirmed carries one market warning, an unmarked one none', () => {
    const table = row(761.1);
    expect(rebasedWarning(table)).toEqual([]);
    expect(rebasedWarning({ ...table, unconfirmed: { earlierPasses: 1 } })).toEqual([
      "poe.ninja's 761.1 exalted per divine is not confirmed: the league is new (1 earlier update), and neither the game's currency exchange nor the trade site has a rate to check it against",
    ]);
  });
});
