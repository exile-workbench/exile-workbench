// @layer unit. A rare PoE2 jewel: rung 0's page prices it when it can, else one search without each line at rung 0's own
// mins, the dearest subset the price with its left-out line dropped, and no other search.
import {
  PriceRunSchema,
  QueryIdSchema,
  type PriceRun,
  type Trade2Listing,
} from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { drive } from '../testing/drive.ts';
import { contextOf, inputOf, listingOf, rolledStats, searchOf } from '../testing/market.ts';
import type { Answer, Command, PricingInput, StatFilter } from '../types.ts';
import { newRunState } from './state.ts';
import { priceWalk } from './walk.ts';

const NOW_MS = 1_789_732_800_000;
const ME = 'Me#1';

/** Small whole rolls of 3 and up: the held kind, asked at the roll itself. */
const LINES = rolledStats('explicit.stat_', 4, 3);

const jewelOf = (stats: readonly StatFilter[]): PricingInput => {
  const input = inputOf(stats);
  return {
    ...input,
    item: { ...input.item, category: 'Jewel', itemClass: 'Jewels', baseType: 'Sapphire' },
  };
};
const JEWEL = jewelOf(LINES);
const without = (n: number, input: PricingInput = JEWEL) =>
  searchOf(
    input,
    input.stats.filter((_, index) => index !== n),
  );
const textOf = (n: number): string => `text of explicit.stat_${String(n)}`;

/** The chaos asks of the whole jewel and of the jewel without line `n`; a negative ask is the user's own. */
type Asks = {
  readonly whole?: readonly number[];
  readonly without?: readonly (readonly number[])[];
};

const listingsOf = (name: string, asks: readonly number[]): readonly Trade2Listing[] =>
  asks.map((amount, k) =>
    listingOf({
      id: `${name}x${String(k)}`,
      amount: Math.abs(amount),
      currency: 'chaos',
      account: amount < 0 ? ME : 'Seller#2',
      indexed: new Date(NOW_MS).toISOString(),
    }),
  );

const marketOf = (asks: Asks, input: PricingInput): ((command: Command) => Answer) => {
  const pages = new Map([
    [
      searchOf(input, input.stats).text,
      { name: 'whole', page: listingsOf('whole', asks.whole ?? []) },
    ],
    ...input.stats.map((_, n) => {
      const name = `w${String(n)}`;
      return [
        without(n, input).text,
        { name, page: listingsOf(name, asks.without?.[n] ?? []) },
      ] as const;
    }),
  ]);
  const listings = new Map(
    [...pages.values()].flatMap(({ page }) => page.map((listing) => [listing.id, listing])),
  );
  return (command) => {
    if (command.kind === 'fetch') {
      return {
        ok: true,
        value: {
          listings: command.ids.flatMap((id) => listings.get(id) ?? []),
          missing: [],
          unasked: [],
          complete: true,
          error: null,
          warnings: [],
          archived: [],
        },
      };
    }
    const found = pages.get(command.text);
    if (found === undefined) {
      throw new Error(`a search nobody expects: ${command.text}`);
    }
    const { name, page } = found;
    return {
      ok: true,
      value: {
        answer: {
          ...(page.length === 0 ? {} : { id: QueryIdSchema.parse(`q-${name}`) }),
          result: page.map(({ id }) => id),
          total: page.length,
        },
        body: command.text,
        archived: null,
        recordId: null,
      },
    };
  };
};

const walked = (
  asks: Asks,
  over: { readonly input?: PricingInput; readonly maxSearches?: number } = {},
): { readonly searches: readonly Command[]; readonly run: PriceRun } => {
  const input = over.input ?? JEWEL;
  const ctx = {
    ...contextOf({ ownAccounts: [ME], nowMs: NOW_MS }),
    ...(over.maxSearches === undefined ? {} : { maxSearches: over.maxSearches }),
  };
  const walk = priceWalk(input, {
    ...ctx,
    runId: 'a'.repeat(32),
    state: newRunState(input, ctx),
    gateMs: () => 1000,
  });
  const { commands, result } = drive(walk, marketOf(asks, input));
  if (!result.ok) {
    throw new Error(`the walk refused: ${result.error.error}`);
  }
  return {
    searches: commands.filter(({ kind }) => kind === 'search'),
    run: PriceRunSchema.parse(result.value),
  };
};

const page = (amount: number, count = 10): readonly number[] =>
  Array.from({ length: count }, () => amount);

describe('best subset', () => {
  it('a jewel its four lines find 2 of is asked without each line at its own rolls and priced by the subset with the dearest price, that line dropped', () => {
    // Without line 2 the band is the highest (82), yet its price, the second cheapest ask, is 10.
    const { searches, run } = walked({
      whole: [90, 95],
      without: [page(20), page(30), [10, 10, ...page(100, 8)], page(5)],
    });

    expect(searches).toEqual([
      searchOf(JEWEL, LINES),
      without(0),
      without(1),
      without(2),
      without(3),
    ]);
    expect(run).toMatchObject({
      status: 'ok',
      price: { amount: 30 },
      basis: 'band',
      droppedMods: [textOf(1)],
      loweredMins: false,
      soften: null,
      floor: null,
      strictAnchor: null,
      queryId: 'q-w1',
      rung: 3,
      spend: { searches: 5 },
    });
    expect(run.modVector.map(({ min }) => min)).toEqual([3, 5, 6]);
    expect(run.steps.map((s) => [s.kind, s.dropped, s.mods, s.total, s.verdict])).toEqual([
      ['rung0', null, 4, 2, null],
      ['subset', [textOf(0)], 3, 10, null],
      ['subset', [textOf(1)], 3, 10, 'dearest'],
      ['subset', [textOf(2)], 3, 10, null],
      ['subset', [textOf(3)], 3, 10, null],
    ]);
  });

  it('a jewel of three lines is asked without each of the three', () => {
    const input = jewelOf(LINES.slice(0, 3));
    const { searches, run } = walked({ without: [page(20), page(5), page(40)] }, { input });

    expect(searches.slice(1)).toEqual([without(0, input), without(1, input), without(2, input)]);
    expect(run).toMatchObject({ price: { amount: 40 }, droppedMods: [textOf(2)] });
  });

  it('5 matches of the whole jewel price it with one search', () => {
    const { searches, run } = walked({ whole: page(50, 5), without: [page(900)] });

    expect(searches).toHaveLength(1);
    expect(run).toMatchObject({ status: 'ok', price: { amount: 50 }, droppedMods: [] });
  });

  it("5 matches with the user's own listing among them price nothing, so the subsets do", () => {
    const { searches, run } = walked({
      whole: [-50, ...page(50, 4)],
      without: [page(20), page(40)],
    });

    expect(searches).toHaveLength(5);
    expect(run).toMatchObject({ status: 'ok', price: { amount: 40 }, droppedMods: [textOf(1)] });
  });

  it('a subset whose asks past its first page are cheaper than it was picked for gives way to the next', () => {
    const { run } = walked({ without: [[...page(30), 5, 5], page(20)] });

    expect(run).toMatchObject({ price: { amount: 20 }, droppedMods: [textOf(1)] });
  });

  it.each([1, 3])('a caller who allows %i searches gets no more', (maxSearches) => {
    const { searches } = walked(
      { whole: [90], without: [page(20), page(40), page(60)] },
      { maxSearches },
    );

    expect(searches).toHaveLength(maxSearches);
  });

  it('no subset at 5 usable asks answers insufficient_data over the fullest one, with no further search', () => {
    const { searches, run } = walked({
      whole: [90],
      without: [[90], [90, 80], [90, 80, 70], []],
    });

    expect(searches).toHaveLength(5);
    expect(run).toMatchObject({
      status: 'insufficient_data',
      price: null,
      comparables: 3,
      droppedMods: [textOf(2)],
      floor: null,
    });
    expect(run.warnings[0]).toBe('too few similar items: 3 for sale, a price needs at least 5');
  });

  it('no match of any subset is no market', () => {
    const { searches, run } = walked({});

    expect(searches).toHaveLength(5);
    expect(run).toMatchObject({ status: 'no-market', droppedMods: [] });
  });
});
