// @layer unit. The exact path, one search and its first 10 ids, and the stat-less fallback that
// takes the first search's priced strangers as its strict anchor.
import { QueryIdSchema, type ListingId, type Trade2Listing } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { assembleRun } from '../run/assemble.ts';
import { drive } from '../testing/drive.ts';
import { loadLadderPure } from '../testing/old-pricer/ladder-pure.ts';
import { inputOf, listingOf, ratesOf, scriptedMarket, searchOf } from '../testing/market.ts';
import type { Answer, Command, PricingInput, StatFilter } from '../types.ts';
import { exactWalk } from './exact.ts';
import { finish, type Finish } from './finish.ts';
import { newRunState, type RunState } from './state.ts';
import type { Finished } from './tail.ts';

const NOW_MS = 1_789_732_800_000;
const FRESH = new Date(NOW_MS).toISOString();
const ACCOUNT = 'Me#1';
const RATES = ratesOf({ divine: 200, exalted: 2 });

const FIRE = {
  tradeIds: ['explicit.stat_fire'],
  text: '+#% to Fire Resistance',
  statRef: '+#% to Fire Resistance',
  tag: 'explicit',
  roll: { min: 30, max: null, dp: false, tradeInvert: false, goodness: 0.5 },
  option: null,
  sourceTiers: [null],
  hidden: false,
  disabled: false,
} as const satisfies StatFilter;

const exactInput = (
  stats: readonly StatFilter[],
  fallback: { readonly on: boolean },
): PricingInput => ({
  ...inputOf(stats),
  mode: 'exact',
  fallbackWithoutStats: fallback.on,
});

const asks = (prefix: string, chaos: readonly number[]): Trade2Listing[] =>
  chaos.map((amount, n) =>
    listingOf({
      id: `${prefix}${String(n)}`,
      amount,
      currency: 'chaos',
      indexed: FRESH,
      account: 'Seller#2',
    }),
  );

/** The n-th search answers the n-th id list under `q<n>`; a fetch answers the pool's listings in the asked order. */
const market = (pages: readonly (readonly Trade2Listing[])[]): ((command: Command) => Answer) => {
  const pool = new Map(pages.flat().map((listing) => [listing.id, listing]));
  let searches = 0;
  return (command) => {
    if (command.kind === 'fetch') {
      const listings = command.ids.flatMap((id: ListingId) => pool.get(id) ?? []);
      return {
        ok: true,
        value: {
          listings,
          missing: [],
          unasked: [],
          complete: true,
          error: null,
          warnings: [],
          archived: [],
        },
      };
    }
    searches += 1;
    const page = pages[searches - 1] ?? [];
    return {
      ok: true,
      value: {
        answer: {
          id: QueryIdSchema.parse(`q${String(searches)}`),
          result: page.map((listing) => listing.id),
          total: page.length,
        },
        body: command.text,
        archived: null,
        recordId: null,
      },
    };
  };
};

type Walked = {
  readonly commands: readonly Command[];
  readonly state: RunState;
  readonly finished: Finished;
  readonly done: Finish;
};

const walk = (
  input: PricingInput,
  responder: (command: Command) => Answer,
  accountName: string | null = ACCOUNT,
): Walked => {
  const state = newRunState(input, { tierTable: null });
  const ctx = {
    nowMs: NOW_MS,
    rates: RATES,
    ownAccounts: accountName === null ? [] : [accountName],
  };
  const { commands, result } = drive(exactWalk(input, { ...ctx, state }), responder);
  if (!result.ok) {
    throw new Error('the exact walk answered a call error');
  }
  if (result.value.kind === 'fetch-failed') {
    throw new Error('the exact walk answered a failed fetch');
  }
  return { commands, state, finished: result.value, done: finish(result.value, state, ctx) };
};

const searchTexts = (commands: readonly Command[]): string[] =>
  commands.flatMap((command) => (command.kind === 'search' ? [command.text] : []));

const warningsOf = (input: PricingInput, walked: Walked): readonly string[] =>
  assembleRun(walked.done, {
    state: walked.state,
    input,
    ctx: { rates: RATES, held: walked.finished.rung },
    runId: '0'.repeat(32),
  }).warnings;

describe('exact', () => {
  it("a first search of 3 stranger asks runs one stat-less second search, names the 3 asks beside the tier's market, adds the waystone priced on its tier warning and never sends a third, a no-market first search still runs the second, and an ok first search or no stat row stops at 1 search", () => {
    const input = exactInput([FIRE], { on: true });
    const tier = asks('tier', [10, 11, 12, 13, 14, 15]);

    const thin = walk(input, market([asks('first', [100, 110, 120]), tier]));
    expect(searchTexts(thin.commands)).toStrictEqual([
      searchOf(input, [FIRE]).text,
      searchOf(input, []).text,
    ]);
    expect(thin.state.spend).toStrictEqual({ searches: 2, fetches: 2 });
    expect(thin.done.strictAnchor).toMatchObject({
      rung: 0,
      total: 3,
      asks: [100, 110, 120],
      applied: true,
    });
    expect(thin.done).toMatchObject({
      status: 'insufficient_data',
      basis: null,
      band: null,
      price: null,
      info: { low: 11, asks: [{ chaos: 100 }, { chaos: 110 }, { chaos: 120 }] },
      queryBody: searchOf(input, []).text,
      modVector: [],
    });
    expect(warningsOf(input, thin)).toStrictEqual([
      'waystone priced by its tier: other players list 3 with these properties, not enough for a price',
      'other players list 3 with every modifier of yours, but ask at least twice what similar items cost',
    ]);

    const empty = walk(input, market([[], tier]));
    expect(searchTexts(empty.commands)).toHaveLength(2);
    expect(empty.done).toMatchObject({ status: 'ok', basis: 'band', strictAnchor: null });
    expect(warningsOf(input, empty)).toStrictEqual([
      'waystone priced by its tier: other players list 0 with these properties, not enough for a price',
    ]);

    const nothing = walk(input, market([[], []]));
    expect(searchTexts(nothing.commands)).toHaveLength(2);
    expect(warningsOf(input, nothing)).toStrictEqual([
      'No market: nothing comparable is listed right now.',
      'waystone searched by its tier too: other players list 0 with these properties, not enough for a price',
    ]);

    const ok = walk(input, market([tier, tier]));
    expect(ok.commands.map((command) => command.kind)).toStrictEqual(['search', 'fetch']);
    expect(ok.state.tierFallback).toBeNull();
    expect(ok.done.status).toBe('ok');

    const statless = exactInput([], { on: true });
    const lone = walk(statless, market([asks('first', [100, 110, 120]), tier]));
    expect(lone.commands.map((command) => command.kind)).toStrictEqual(['search', 'fetch']);
    expect(lone.done.status).toBe('insufficient_data');
    expect(lone.state.tierFallback).toBeNull();
  });

  it('a stale first page prices with no fallback (R29, ADR-0011), and the fallback reasons name an own-only page and an unconvertible page', () => {
    const input = exactInput([FIRE], { on: true });
    const tier = asks('tier', [10, 11, 12, 13, 14, 15]);
    const old = '2026-01-01T00:00:00.000Z';
    const stale = Array.from({ length: 6 }, (_, n) =>
      listingOf({
        id: `s${String(n)}`,
        amount: 10 + n,
        currency: 'chaos',
        indexed: old,
        account: 'Seller#2',
      }),
    );
    const own = [10, 11].map((amount, n) =>
      listingOf({
        id: `o${String(n)}`,
        amount,
        currency: 'chaos',
        indexed: FRESH,
        account: ACCOUNT,
      }),
    );
    const mirror = [
      listingOf({ id: 'm0', amount: 1, currency: 'mirror', indexed: FRESH, account: 'Seller#2' }),
      listingOf({ id: 'm1', amount: 2, currency: 'mirror', indexed: FRESH, account: ACCOUNT }),
    ];
    const staleRun = walk(input, market([stale, tier]));
    expect(staleRun.state.tierFallback).toBeNull();
    expect(staleRun.done.status).toBe('ok');
    expect(staleRun.done.summary?.stale).toBe(true);
    expect(walk(input, market([own, tier])).state.tierFallback).toBe(
      '2 for sale with these properties, all your own',
    );
    expect(walk(input, market([mirror, tier])).state.tierFallback).toBe(
      '1 for sale at a price in a currency with no rate',
    );
  });
});

/** trade2 listing ids are alphanumeric (contracts' `ListingIdSchema`): the fixture's `x1-0` becomes `x10`. */
const idOf = (fixtureId: string): string => fixtureId.replaceAll('-', '');

const exactCases = () => {
  const section = loadLadderPure().sections.find((s) => s.section === 'exactSuggest');
  if (section?.section !== 'exactSuggest') {
    throw new Error('ladder-pure.json has no exactSuggest section');
  }
  return section;
};

describe('exact fixture', () => {
  it('the 11 exactSuggest cases of ladder-pure.json answer their status, band, comparables and the no-market line or the count it names', () => {
    const { constants, cases } = exactCases();
    expect(cases).toHaveLength(11);
    const rates = ratesOf(constants.rates);
    const input = exactInput([], { on: false });
    for (const c of cases) {
      const listings = c.page.map((listing) =>
        listingOf({
          id: idOf(listing.id),
          amount: listing.listing.price.amount,
          currency: listing.listing.price.currency,
          indexed: listing.listing.indexed,
          account: listing.listing.account.name,
        }),
      );
      const state = newRunState(input, { tierTable: null });
      const ctx = { nowMs: constants.nowMs, rates, ownAccounts: [constants.account] };
      const { commands, result } = drive(
        exactWalk(input, { ...ctx, state }),
        scriptedMarket([c.total], listings),
      );
      if (!result.ok || result.value.kind === 'fetch-failed') {
        throw new Error(`${c.name}: the exact walk failed`);
      }
      const done = finish(result.value, state, ctx);
      // The old pricer never swept. The one page with more matches than it holds, asks from 10 chaos, can hide a
      // 1 exalted ask (2 chaos), so one search more asks for them; the market has none and the answer stays the old one.
      const swept = commands.filter((command) => command.sweep === true);
      expect(swept, c.name).toHaveLength(c.total > c.page.length ? 1 : 0);
      expect(searchTexts(commands), c.name).toHaveLength(c.searches + swept.length);
      expect(
        commands.flatMap((command) => (command.kind === 'fetch' ? [command.ids] : [])),
        c.name,
      ).toStrictEqual(c.fetched.map((ids) => ids.map((id) => idOf(id))));
      if (c.result === null) {
        // The old door's line as it was, or the count of the page in our words.
        expect(done.status, c.name).toBe('no-market');
        const count = /\d+/u.exec(c.error ?? '')?.[0];
        expect(done.warnings.at(-1), c.name).toContain(
          count === undefined ? c.error : `${count} similar items for sale`,
        );
        continue;
      }
      // This departs from the old pricer (ADR-0011): its stale page answered insufficient_data, ours stays ok.
      expect(done.status, c.name).toBe(c.result.stale ? 'ok' : c.result.status);
      expect(done.summary?.stale, c.name).toBe(c.result.stale);
      expect(done.summary?.band ?? null, c.name).toStrictEqual(c.result.band);
      expect(done.summary?.comparables, c.name).toBe(c.result.comparables);
    }
  });
});
