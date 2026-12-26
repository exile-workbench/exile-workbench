// @layer unit. S4 Task 9: the scripted-walk driver, the market factories and the arbitraries the walk's
// property tests run on.
import { ListingIdSchema, QueryIdSchema, type ListingId } from '@exile-workbench/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { Answer, Command, Trade2FetchOutcome } from '../types.ts';
import { fetchStep, searchStep } from '../walk/commands.ts';
import { newRunState } from '../walk/state.ts';
import { arbMarket, arbStatSet, PROPERTY_SEED } from './arbitraries.ts';
import { drive } from './drive.ts';
import { inputOf, listingOf, pricedPage, ratesOf, scriptedMarket, searchOf } from './market.ts';

const LABEL = { kind: 'drop', dropped: [], softened: null, factor: null } as const;

/** Yields `count` searches of distinct bodies and returns the answers it was resumed with. */
function* echo(count: number): Generator<Command, Answer[], Answer> {
  const seen: Answer[] = [];
  for (let n = 0; n < count; n += 1) {
    seen.push(yield searchOf(inputOf([]), []));
  }
  return seen;
}

const failed = (detail: string): Answer => ({
  ok: false,
  error: { kind: 'refused', reason: 'budget', retryAfterMs: null, detail },
});

const searchResult = (answer: Answer | 'over-budget') =>
  answer !== 'over-budget' && answer.ok && 'answer' in answer.value ? answer.value.answer : null;

const fetchResult = (answer: Answer): Trade2FetchOutcome | null =>
  answer.ok && !('answer' in answer.value) ? answer.value : null;

/** One search over the walk's real helpers, then a fetch of its first `take` ids. */
function* searchThenFetch(take: number) {
  const input = inputOf([]);
  const state = newRunState(input, { tierTable: null });
  const searched = yield* searchStep(state, searchOf(input, []), LABEL);
  if (searched === 'over-budget') {
    return { searched, fetched: null, state };
  }
  const answer = searchResult(searched);
  if (answer?.id === undefined) {
    return { searched, fetched: null, state };
  }
  const fetched = yield* fetchStep(state, answer.id, answer.result.slice(0, take));
  return { searched, fetched, state };
}

describe('drive', () => {
  it('replays a scripted answer list in order and keeps every command', () => {
    const answers = [failed('a'), failed('b'), failed('c')];
    const { commands, result } = drive(echo(3), answers);
    expect(result).toEqual(answers);
    expect(commands.map((command) => command.kind)).toEqual(['search', 'search', 'search']);
    expect(() => drive(echo(3), answers.slice(0, 2))).toThrow(
      'drive: command 3 (search) has no scripted answer, the list holds 2',
    );
  });

  it('a scripted market answers the n-th search with the n-th total, a refusal as its error, and fetches pages from the listings in the requested order', () => {
    const listings = ['l0', 'l1', 'l2'].map((id) =>
      listingOf({ id, amount: 5, currency: 'chaos' }),
    );
    const refusal = {
      kind: 'refused',
      reason: 'budget',
      retryAfterMs: 30_000,
      detail: 'scripted',
    } as const;
    const market = scriptedMarket([2, refusal, 7], listings);
    const first = drive(searchThenFetch(2), market);
    expect(first.commands.map((command) => command.kind)).toEqual(['search', 'fetch']);
    expect(first.result.state.spend).toEqual({ searches: 1, fetches: 1 });
    expect(searchResult(first.result.searched)).toEqual({
      id: QueryIdSchema.parse('q1'),
      result: ['l0', 'l1'],
      total: 2,
    });
    expect(fetchResult(first.result.fetched ?? failed('none'))?.listings).toEqual(
      listings.slice(0, 2),
    );
    expect(drive(searchThenFetch(2), market).result.searched).toEqual({
      ok: false,
      error: refusal,
    });
    const third = drive(searchThenFetch(3), market).result;
    expect(searchResult(third.searched)?.total).toBe(7);
    expect(searchResult(third.searched)?.result).toEqual(['l0', 'l1', 'l2']);
    expect(searchResult(drive(searchThenFetch(0), market).result.searched)?.total).toBe(0);
    const ids: ListingId[] = ['l2', 'gone', 'l0'].map((id) => ListingIdSchema.parse(id));
    const page = fetchResult(market({ kind: 'fetch', queryId: QueryIdSchema.parse('q1'), ids }));
    expect(page?.listings.map((listing) => listing.id)).toEqual(['l2', 'l0']);
    expect(page?.missing).toEqual(['gone']);
  });

  it('a factory prices its listings through summarise, chaos by the rate table and an unpriced ask named in the warning', () => {
    const asks = [
      { id: 'a1', amount: 10, currency: 'chaos' },
      { id: 'a2', amount: 2, currency: 'divine' },
      { id: 'a3', amount: 30, currency: 'chaos' },
      { id: 'a4', amount: 40, currency: 'chaos' },
      { id: 'a5', amount: 1, currency: 'orb-z' },
      { id: 'a6', amount: 1, currency: 'chaos', account: 'me' },
    ];
    const { listings, chaos, summary } = pricedPage(asks, {
      nowMs: 0,
      rates: ratesOf({ divine: 10 }),
      ownAccounts: ['me'],
    });
    expect(listings.map((listing) => listing.id)).toEqual(asks.map((ask) => ask.id));
    expect(chaos).toEqual([10, 20, 30, 40, null, 1]);
    expect(summary.kept.map((ask) => [ask.id, ask.chaos])).toEqual([
      ['a1', 10],
      ['a2', 20],
      ['a3', 30],
      ['a4', 40],
    ]);
    expect(summary.droppedMine).toBe(1);
    expect(summary.warnings).toEqual([
      'listings left out because poe.ninja has no rate for their currency: 1, in orb-z (1)',
    ]);
  });

  it('every arbitrary stat set builds a body and every arbitrary market answers each search within its script', () => {
    fc.assert(
      fc.property(arbStatSet(), arbMarket(), (stats, { script, listings }) => {
        const input = inputOf(stats);
        const command = searchOf(input, stats);
        expect(command.text).toBe(JSON.stringify(command.body));
        const market = scriptedMarket(script, listings);
        for (const entry of [...script, 0]) {
          const answer = market(command);
          if (typeof entry === 'number') {
            expect(searchResult(answer)?.total).toBe(entry);
            expect(searchResult(answer)?.result).toHaveLength(Math.min(entry, listings.length));
          } else {
            expect(answer).toEqual({ ok: false, error: entry });
          }
        }
      }),
      { seed: PROPERTY_SEED, numRuns: 300 },
    );
  });

  it('a failing property names the fixed seed in its message', () => {
    expect(() => {
      fc.assert(
        fc.property(fc.integer(), () => false),
        { seed: PROPERTY_SEED },
      );
    }).toThrow(`seed: ${String(PROPERTY_SEED)}`);
  });
});
