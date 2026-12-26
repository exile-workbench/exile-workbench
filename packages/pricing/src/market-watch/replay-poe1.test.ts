// @layer unit. S28 R4, AC5, D-S28X-7: a PoE1 replay needs no exalted rate, a PoE2 one is refused without it.
import { readFixture } from '@exile-workbench/config/testing';
import {
  parseJson,
  PriceRunSchema,
  QueryIdSchema,
  type PriceRun,
} from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { listingOf, ratesOf } from '../testing/market.ts';
import { assembleReplay } from './replay.ts';

const NOW = Date.UTC(2026, 10, 30, 12, 0, 0);

const ring = (): PriceRun => {
  const parsed = parseJson(
    readFixture('packages/contracts/fixtures/price/run-ring.json'),
    PriceRunSchema,
    'PriceRun',
  );
  if (!parsed.ok) {
    throw new Error('run-ring.json does not parse');
  }
  return parsed.value;
};

const replayed = (source: PriceRun, rates: Readonly<Record<string, number>>) =>
  assembleReplay(
    source,
    {
      searchTotal: 20,
      queryId: QueryIdSchema.parse('q1'),
      listings: Array.from({ length: 20 }, (_, n) =>
        listingOf({
          id: `l${String(n)}`,
          amount: 100 + n,
          currency: 'chaos',
          indexed: new Date(NOW).toISOString(),
          account: `Seller#${String(n)}`,
        }),
      ),
      fetches: 1,
      sweeps: [],
      unchecked: [],
    },
    { nowMs: NOW, rates: ratesOf(rates), ownAccounts: [], runId: 'a'.repeat(32) },
  );

describe('PoE1 replay rates', () => {
  it('a PoE1 source without an exalted rate prices in chaos and records divine alone, a PoE2 source is refused, and either without divine is refused', () => {
    const poe1 = replayed({ ...ring(), game: 'poe1' }, { divine: 200 });
    expect(poe1.ok ? [poe1.value.status, poe1.value.rates] : poe1.error).toEqual([
      'ok',
      { divine: 200 },
    ]);
    const refused = {
      ok: false,
      error: { kind: 'invalid-run', detail: 'rates: no divine and exalted rate' },
    };
    expect(replayed(ring(), { divine: 200 })).toEqual(refused);
    expect(replayed({ ...ring(), game: 'poe1' }, { exalted: 2 })).toEqual(refused);
  });
});
