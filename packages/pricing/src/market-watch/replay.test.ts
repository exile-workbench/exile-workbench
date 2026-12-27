// @layer unit. The replay run carries the source's identity and prices the one page.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { readFixture } from '@exile-workbench/config/testing';
import {
  CurrencyIdSchema,
  parseJson,
  PriceRunSchema,
  QueryIdSchema,
  Trade2FetchAnswerSchema,
  type PriceRun,
  type Trade2Listing,
} from '@exile-workbench/contracts';
import { summarise } from '../band/summarise.ts';
import { hiddenAsksWarning, lowerRollsWarning } from '../run/warnings.ts';
import { listingOf, ratesOf } from '../testing/market.ts';
import { assembleReplay, type ReplayContext } from './replay.ts';

const NOW = Date.UTC(2026, 9, 1, 12, 0, 0);
const QUERY = QueryIdSchema.parse('q-replay');
const RUN_ID = 'a'.repeat(32);

const ringOf = (): PriceRun => {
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

/** A recorded securable fetch page: its body parsed with the fetch schema. */
const fetchedPage = (): readonly Trade2Listing[] => {
  const record = parseJson(
    readFixture('packages/contracts/fixtures/trade2/f/fetch-securable.json'),
    z.object({ body: z.string() }),
    'fetch-securable.json',
  );
  if (!record.ok) {
    throw new Error('fetch-securable.json does not parse');
  }
  const body = parseJson(record.value.body, Trade2FetchAnswerSchema, 'Trade2FetchAnswer');
  if (!body.ok) {
    throw new Error('fetch-securable.json body does not parse');
  }
  return body.value.result.flatMap((l) => (l === null ? [] : [l]));
};

/** A rate for every currency the page asks in, divine and exalted included. */
const ctxOf = (
  listings: readonly Trade2Listing[],
  ownAccounts: readonly string[],
): ReplayContext => {
  const rates: Record<string, number> = { chaos: 1, divine: 300, exalted: 2 };
  for (const l of listings) {
    const c = l.listing.price?.currency;
    if (c !== undefined && rates[c] === undefined) {
      rates[c] = 3;
    }
  }
  return { nowMs: NOW, rates: ratesOf(rates), ownAccounts, runId: RUN_ID };
};

const CARRIED = [
  'league',
  'queryBody',
  'modVector',
  'droppedMods',
  'loweredMins',
  'soften',
  'relaxedIdentity',
  'unimposedMods',
  'populationSwap',
] as const;

/** A page no currency sweep touched. */
const UNSWEPT = { sweeps: [], unchecked: [] } as const;

describe('replay assembly', () => {
  it('fetch-securable page summarised by assembleReplay and by summarise with the same ownAccounts gives equal band, mode, status and droppedMine', () => {
    const listings = fetchedPage();
    const own = ['Seller6#0006'];
    const ctx = ctxOf(listings, own);
    const summary = summarise(listings, { nowMs: NOW, rates: ctx.rates, ownAccounts: own });
    const run = assembleReplay(
      ringOf(),
      { searchTotal: listings.length, queryId: QUERY, listings, fetches: 1, ...UNSWEPT },
      ctx,
    );
    expect(run.ok).toBe(true);
    if (!run.ok) {
      return;
    }
    expect(summary.droppedMine).toBeGreaterThan(0);
    expect({
      band: run.value.band ?? (summary.status === 'ok' ? null : summary.band),
      mode: run.value.mode,
      status: run.value.status,
      droppedMine: run.value.droppedMine,
    }).toEqual({
      band: summary.band,
      mode: summary.mode,
      status: summary.status,
      droppedMine: summary.droppedMine,
    });
  });

  it("a PoE2 replay is priced at the second cheapest ask, a PoE1 one at the band's low", () => {
    const listings = Array.from({ length: 10 }, (_, n) =>
      listingOf({ id: `l${String(n)}`, amount: 10 + n, currency: 'chaos' }),
    );
    const pricesOf = (source: PriceRun) => {
      const page = { searchTotal: 10, queryId: QUERY, listings, fetches: 1, ...UNSWEPT };
      const run = assembleReplay(source, page, ctxOf(listings, []));
      return run.ok ? [run.value.price?.amount, run.value.divine, run.value.band?.low] : run.error;
    };
    expect(pricesOf(ringOf())).toEqual([11, 11 / 300, 11.8]);
    expect(pricesOf({ ...ringOf(), game: 'poe1' })).toEqual([11.8, 11.8 / 300, 11.8]);
  });

  it('over random source runs every carried field equals the source, rungs is empty, spend is 1 search and n fetches, steps holds one search step and runId differs (property)', () => {
    const listings = fetchedPage();
    const ctx = ctxOf(listings, []);
    const ring = ringOf();
    fc.assert(
      fc.property(
        fc.record({
          droppedMods: fc.array(fc.string(), { maxLength: 3 }),
          loweredMins: fc.boolean(),
          relaxedIdentity: fc.array(fc.string(), { maxLength: 3 }),
          unimposedMods: fc.array(fc.string(), { maxLength: 3 }),
          soften: fc.option(
            fc.record({
              path: fc.string(),
              factor: fc.double({ min: 0, max: 2, noNaN: true }),
              step: fc.nat(5),
            }),
            { nil: null },
          ),
          populationSwap: fc.option(
            fc.record({
              droppedText: fc.string(),
              ratio: fc.double({ min: 0, max: 100, noNaN: true }),
            }),
            { nil: null },
          ),
          fetches: fc.integer({ min: 0, max: 2 }),
        }),
        ({ fetches, ...carried }) => {
          const source: PriceRun = { ...ring, ...carried };
          const run = assembleReplay(
            source,
            { searchTotal: listings.length, queryId: QUERY, listings, fetches, ...UNSWEPT },
            ctx,
          );
          expect(run.ok).toBe(true);
          if (!run.ok) {
            return;
          }
          for (const key of CARRIED) {
            expect(run.value[key], key).toEqual(source[key]);
          }
          expect(run.value.rungs).toEqual([]);
          expect(run.value.spend).toEqual({ searches: 1, fetches });
          expect(run.value.steps.map((s) => s.kind)).toEqual(['search']);
          expect(run.value.runId).not.toBe(source.runId);
          expect([run.value.floor, run.value.strictAnchor]).toEqual([null, null]);
        },
      ),
      { numRuns: 50 },
    );
  });

  it('a run that fails PriceRunSchema answers Err invalid-run naming the first issue path, never a run', () => {
    const listings = fetchedPage();
    const answer = assembleReplay(
      ringOf(),
      { searchTotal: listings.length, queryId: QUERY, listings, fetches: 1, ...UNSWEPT },
      { ...ctxOf(listings, []), runId: 'not-hex' },
    );
    expect(answer.ok ? null : answer.error.kind).toBe('invalid-run');
    expect(answer.ok ? '' : answer.error.detail).toMatch(/^runId: /);
  });

  it('a page of own listings only answers no-market with the own-listings sentences and no anchor, floor or relaxation step', () => {
    const listings = fetchedPage();
    const accounts = [...new Set(listings.flatMap((l) => l.listing.account?.name ?? []))];
    const run = assembleReplay(
      ringOf(),
      { searchTotal: listings.length, queryId: QUERY, listings, fetches: 1, ...UNSWEPT },
      ctxOf(listings, accounts),
    );
    expect(run.ok).toBe(true);
    if (!run.ok) {
      return;
    }
    expect(run.value.status).toBe('no-market');
    expect(run.value.warnings[0]).toBe('only your own listings matched');
    expect(run.value.warnings[1]).toMatch(/^10 similar items for sale, 10 of them your own/);
    expect([run.value.band, run.value.floor, run.value.strictAnchor, run.value.queryId]).toEqual([
      null,
      null,
      null,
      null,
    ]);
    expect(run.value.steps).toHaveLength(1);
    expect(run.value.droppedMine).toBe(listings.length);
  });

  it('a replay of a run whose price stands on lower rolls says so too, and carries no other warning of its source', () => {
    const listings = fetchedPage();
    const lowerRolls = [{ text: '+2 to Level', min: 1 }];
    const run = assembleReplay(
      { ...ringOf(), lowerRolls, warnings: [hiddenAsksWarning(['divine'])] },
      { searchTotal: listings.length, queryId: QUERY, listings, fetches: 1, ...UNSWEPT },
      ctxOf(listings, []),
    );
    expect(run.ok ? run.value.warnings : null).toEqual([lowerRollsWarning(lowerRolls)]);
    expect(run.ok ? run.value.lowerRolls : null).toEqual(lowerRolls);
  });

  it('a swept page adds one row per sweep after the stored body row, its searches in the spend, and an unchecked currency as one warning', () => {
    const listings = fetchedPage();
    const row = {
      index: 1,
      kind: 'currency-sweep',
      mods: null,
      total: 40,
      dropped: null,
      softened: null,
      factor: null,
      verdict: null,
      currency: CurrencyIdSchema.parse('exalted'),
    };
    const run = assembleReplay(
      ringOf(),
      {
        searchTotal: 124,
        queryId: QUERY,
        listings,
        fetches: 2,
        sweeps: [row],
        unchecked: ['divine'],
      },
      ctxOf(listings, []),
    );
    expect(run.ok ? run.value.steps.map((step) => [step.index, step.kind, step.mods]) : []).toEqual(
      [
        [1, 'search', ringOf().modVector.length],
        [2, 'currency-sweep', ringOf().modVector.length],
      ],
    );
    expect(run.ok ? run.value.spend : null).toEqual({ searches: 2, fetches: 2 });
    expect(run.ok ? run.value.warnings : []).toContain(hiddenAsksWarning(['divine']));
    expect(run.ok ? run.value.totalMatching : null).toBe(124);
  });
});
