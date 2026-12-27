// @layer unit. Each status-rule mutation row fails with a ContractViolation on four page cases, as a PriceRun and as a PriceAnswer.
// A PriceRun for a case is run-ring.json with the case response's shared members laid over it (status, price, divine,
// basis, band, comparables, queryId, rung, spend, warnings, rates, ratesFrom, league, game and the optional
// stack, thin, unidentified, uniqueCandidates); a non-null answer floor is widened with empty droppedIdentity and asks.
// Every other member (info, the tape, the replay identity) stays run-ring's. Both unmutated values must parse first.
import { readFixture } from '@exile-workbench/config/testing';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { PAGE_PRICE_FILE } from '../../fixtures/price-request.cases.ts';
import { RUN_RING } from '../../fixtures/price-run.cases.ts';
import { parseJson } from '../common/parse.ts';
import type { ContractViolation } from '../common/violation.ts';
import type { Result } from '../result.ts';
import { parsePriceAnswer } from './answer.ts';
import { parsePriceRun } from './run.ts';

type Members = Readonly<Record<string, unknown>>;

const CASES = ['ringExalted', 'staleBand', 'noMarket', 'uncutGemExchange'] as const;

const SHARED = [
  'status',
  'price',
  'divine',
  'basis',
  'band',
  'comparables',
  'queryId',
  'rung',
  'spend',
  'warnings',
  'rates',
  'ratesFrom',
  'league',
  'game',
  'stack',
  'thin',
  'unidentified',
  'uniqueCandidates',
] as const;

type Row = { readonly label: string; readonly patch: Members; readonly path: string };

// Each patch sets the status the rule belongs to, so it breaks that rule on every case.
const ROWS: readonly Row[] = [
  { label: 'status ok with price null', patch: { status: 'ok', price: null }, path: 'price' },
  {
    label: 'a band case with price.amount over band.low',
    patch: {
      status: 'ok',
      basis: 'band',
      band: { low: 1, high: 2 },
      price: { amount: 1.5, currency: 'chaos' },
      divine: 0.1,
    },
    path: 'price.amount',
  },
  {
    label: 'a PoE1 band case with price.amount under band.low, as only PoE2 has it',
    patch: {
      status: 'ok',
      game: 'poe1',
      basis: 'band',
      band: { low: 1, high: 2 },
      price: { amount: 0.5, currency: 'chaos' },
      divine: 0.1,
    },
    path: 'price.amount',
  },
  {
    // S4 R53: only basis band lets a PoE2 price lie under the low.
    label: 'an anchored PoE2 price under band.low',
    patch: {
      status: 'ok',
      game: 'poe2',
      basis: 'anchor',
      band: { low: 1, high: 2 },
      price: { amount: 0.5, currency: 'chaos' },
      divine: 0.1,
    },
    path: 'price.amount',
  },
  {
    label: 'insufficient_data with a band',
    patch: { status: 'insufficient_data', band: { low: 1, high: 1 } },
    path: 'band',
  },
  {
    label: 'insufficient_data with no warning',
    patch: { status: 'insufficient_data', warnings: [] },
    path: 'warnings',
  },
  {
    label: 'no-market with comparables 3',
    patch: { status: 'no-market', comparables: 3 },
    path: 'comparables',
  },
  {
    label: 'exchange with rung 2',
    patch: { status: 'ok', basis: 'exchange', rung: 2 },
    path: 'rung',
  },
] as const;

const recordSchema = z.record(z.string(), z.unknown());

const pageSchema = z.looseObject({
  cases: z.record(z.string(), z.looseObject({ response: recordSchema })),
});

const readCases = (): Readonly<Record<string, Members>> => {
  const page = parseJson(readFixture(PAGE_PRICE_FILE), pageSchema, 'PagePriceCases');
  const ring = parseJson(readFixture(RUN_RING), recordSchema, 'RunRing');
  if (!page.ok || !ring.ok) {
    throw new Error('the page cases or run-ring do not read');
  }
  const runOf = (response: Members): Members => {
    const shared = SHARED.filter((key) => Object.hasOwn(response, key)).map(
      (key): readonly [string, unknown] => [key, response[key]],
    );
    const { floor } = response;
    const runFloor =
      typeof floor === 'object' && floor !== null
        ? { ...floor, droppedIdentity: [], asks: [] }
        : null;
    return { ...ring.value, ...Object.fromEntries(shared), floor: runFloor };
  };
  return Object.fromEntries(
    CASES.flatMap((label) => {
      const response = page.value.cases[label]?.response;
      if (response === undefined) {
        throw new Error(`no case ${label}`);
      }
      return [
        [`${label} answer`, response],
        [`${label} run`, runOf(response)],
      ];
    }),
  );
};

const parseAs = (name: string): ((raw: unknown) => Result<unknown, ContractViolation>) =>
  name.endsWith(' run') ? parsePriceRun : parsePriceAnswer;

describe('status rules', () => {
  it('each mutation row fails with a ContractViolation on ringExalted, staleBand, noMarket and uncutGemExchange as both PriceRun and PriceAnswer', () => {
    const values = readCases();
    expect(Object.keys(values)).toHaveLength(8);
    const controls = Object.entries(values).filter(([name, value]) => !parseAs(name)(value).ok);
    expect(controls.map(([name]) => name)).toEqual([]);

    const outcomes = Object.entries(values).flatMap(([name, value]) =>
      ROWS.map((row) => {
        const parsed = parseAs(name)({ ...value, ...row.patch });
        const paths = parsed.ok ? [] : parsed.error.issues.map((issue) => issue.path.join('.'));
        return {
          at: `${name}: ${row.label}`,
          kind: parsed.ok ? 'parsed' : parsed.error.kind,
          schema: parsed.ok ? null : parsed.error.schema,
          atPath: paths.includes(row.path),
        };
      }),
    );
    expect(outcomes).toHaveLength(64);
    expect(outcomes.filter((outcome) => outcome.kind !== 'contract' || !outcome.atPath)).toEqual(
      [],
    );
    expect(new Set(outcomes.map((outcome) => outcome.schema))).toEqual(
      new Set(['PriceRun', 'PriceAnswer']),
    );
  });
});
