// @layer unit. S21 R10, R35, AC9: `onCall` runs once before each walk command, in command order, with the searches asked
// so far and the budget in force, and a run without it is the same run.
import {
  ListingIdSchema,
  QueryIdSchema,
  type PriceStep,
  type Trade2Listing,
} from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { contextOf, inputOf, listingOf, rolledStats } from '../testing/market.ts';
import type { PricingDeps, RunContext, StatFilter } from '../types.ts';
import { runPricing } from './driver.ts';

const NOW_MS = 1_789_732_800_000;
const FRESH = new Date(NOW_MS).toISOString();

const ctx = (): RunContext => contextOf({ ownAccounts: ['Me#1'], nowMs: NOW_MS });

/** A complete page with nothing missing. */
const PAGE = {
  missing: [],
  unasked: [],
  complete: true,
  error: null,
  warnings: [],
  archived: [],
} as const;

type Event =
  | {
      readonly at: 'onCall';
      readonly family: 'search' | 'fetch';
      readonly searchN: number;
      readonly budget: number;
    }
  | { readonly at: 'command'; readonly family: 'search' | 'fetch' };

type Opts = { readonly onCall: boolean };

/** Search n answers `totals[n-1]` stranger asks of 100 + k chaos under `q<n>`; a fetch answers its ids' listings. */
const depsOf = (totals: readonly number[], events: Event[], opts: Opts): PricingDeps => {
  const pool = new Map<string, Trade2Listing>();
  const searched = { n: 0 };
  const steps: PriceStep[] = [];
  return {
    search: async (text) => {
      events.push({ at: 'command', family: 'search' });
      await Promise.resolve();
      searched.n += 1;
      const n = searched.n;
      const total = totals[n - 1] ?? 0;
      const ids = Array.from({ length: total }, (_, k) =>
        ListingIdSchema.parse(`s${String(n)}x${String(k)}`),
      );
      for (const [k, id] of ids.entries()) {
        pool.set(
          id,
          listingOf({
            id,
            amount: 100 + k,
            currency: 'chaos',
            indexed: FRESH,
            account: 'Seller#2',
          }),
        );
      }
      const answer = { id: QueryIdSchema.parse(`q${String(n)}`), result: ids, total };
      return { ok: true, value: { answer, body: text, archived: null, recordId: null } };
    },
    fetch: async (_queryId, ids) => {
      events.push({ at: 'command', family: 'fetch' });
      await Promise.resolve();
      return { ok: true, value: { ...PAGE, listings: ids.flatMap((id) => pool.get(id) ?? []) } };
    },
    delay: async () => {
      await Promise.resolve();
    },
    gateMs: () => 1000,
    priceExchange: () => {
      throw new Error('a ladder run never prices an exchange line');
    },
    onPage: () => undefined,
    onStep: (step) => steps.push(step),
    signal: new AbortController().signal,
    ...(opts.onCall
      ? {
          onCall: (call) => {
            events.push({ at: 'onCall', ...call });
          },
        }
      : {}),
  };
};

const walk = async (stats: readonly StatFilter[], totals: readonly number[], opts: Opts) => {
  const events: Event[] = [];
  const ran = await runPricing(inputOf(stats), ctx(), depsOf(totals, events, opts));
  return { events, ran };
};

/** Each command with the onCall right before it, as `<family> <searchN>/<budget>`. */
const pairs = (events: readonly Event[]): string[] =>
  events.flatMap((event, i) => {
    if (event.at !== 'command') {
      return [];
    }
    const before = events[i - 1];
    return before?.at === 'onCall' && before.family === event.family
      ? [`${event.family} ${String(before.searchN)}/${String(before.budget)}`]
      : [`${event.family} without onCall`];
  });

describe('driver onCall', () => {
  it('a ladder walk calls onCall once right before each command, in command order, with searchN and budget 5', async () => {
    // Three searches, each with its one fetch (the anchor and the two quorum pages).
    const ladder = await walk(rolledStats('explicit.stat_', 5, 20), [5, 5, 12], { onCall: true });

    expect(pairs(ladder.events)).toEqual([
      'search 1/5',
      'fetch 1/5',
      'search 2/5',
      'fetch 2/5',
      'search 3/5',
      'fetch 3/5',
    ]);
    expect(ladder.events.filter((e) => e.at === 'onCall')).toHaveLength(6);
  });

  it('a walk with no droppable stat calls onCall with the identity budget of 10 from the first search', async () => {
    const identity = await walk(rolledStats('implicit.stat_', 3, 10), [12, 12, 12], {
      onCall: true,
    });

    expect(pairs(identity.events).slice(0, 2)).toEqual(['search 1/10', 'fetch 1/10']);
  });

  it('a walk without onCall is the same run with the same commands', async () => {
    const ladder = await walk(rolledStats('explicit.stat_', 5, 20), [5, 5, 12], { onCall: true });

    const bare = await walk(rolledStats('explicit.stat_', 5, 20), [5, 5, 12], { onCall: false });

    expect(bare.ran).toEqual(ladder.ran);
    expect(bare.events).toEqual(ladder.events.filter((e) => e.at === 'command'));
  });
});
