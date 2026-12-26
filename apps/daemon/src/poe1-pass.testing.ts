// Test double: the stored PoE1 pass of the dense fixture, split and rates by the production derivation (price, market-watch, the run parts).
import { readFixture } from '@exile-workbench/config/testing';
import { parseJsonText, type LeagueId } from '@exile-workbench/contracts';
import { poe1RatesOf, splitDense } from '@exile-workbench/pricing';
import type { StoredDense } from './define-module.ts';

/** The dense fixture as the pass of `league`, downloaded at `ts`. */
export const poe1PassOf = (league: LeagueId, ts: number): StoredDense => {
  const pretty = parseJsonText(
    readFixture('packages/contracts/fixtures/ninja-poe1/dense-overview.json'),
  );
  if (!pretty.ok) {
    throw new Error('the dense fixture is no JSON');
  }
  const body = JSON.stringify(pretty.value);
  const split = splitDense(body);
  const from = { source: 'archived', downloadedMs: ts, bodySha256: 'e'.repeat(64) } as const;
  return {
    id: 1,
    league,
    body,
    ts,
    pass: { split, rates: poe1RatesOf(split, from), downloadedMs: ts },
  };
};
