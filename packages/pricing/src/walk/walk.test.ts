// @layer unit. S4 R1, R11, R15, R18: `priceWalk` composes preflight, rung 0, the dial, the strict anchor, the thin
// schedule, the drop loop, the tail, `finish` and `assembleRun` into one pure generator.
import {
  LeagueIdSchema,
  ListingIdSchema,
  PriceRunSchema,
  QueryIdSchema,
  type Trade2Listing,
} from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import type { NinjaView } from '../ninja/types.ts';
import { drive } from '../testing/drive.ts';
import { inputOf, listingOf, ratesOf, scriptedMarket } from '../testing/market.ts';
import type { Answer, Command, PricingInput, StatFilter } from '../types.ts';
import { newRunState } from './state.ts';
import { priceWalk } from './walk.ts';

const NOW_MS = 1_789_732_800_000;
const FRESH = new Date(NOW_MS).toISOString();
const RUN_ID = 'a'.repeat(32);

const statOf = (tradeId: string, statRef: string, min: number): StatFilter => ({
  tradeIds: [tradeId],
  text: `text of ${tradeId}`,
  statRef,
  tag: 'explicit',
  roll: { min, max: null, dp: false, tradeInvert: false, goodness: 0.5 },
  option: null,
  sourceTiers: [null],
  hidden: false,
  disabled: false,
});

// Drop order: chaos (class 0), fire and cold (class 1, input order), strength (3), then class 5 in input order.
const CHAOS = statOf('explicit.stat_chaos', '+#% to Chaos Resistance', 20);
const FIRE = statOf('explicit.stat_fire', '+#% to Fire Resistance', 30);
const COLD = statOf('explicit.stat_cold', '+#% to Cold Resistance', 30);
const STR = statOf('explicit.stat_str', '+# to Strength', 25);
const LIFE = statOf('explicit.stat_life', '+# to maximum Life', 60);
const RARITY = statOf('explicit.stat_rarity', '#% increased Rarity of Items found', 15);
const MANA = statOf('explicit.stat_mana', '+# to maximum Mana', 40);
const ARMOUR = statOf('explicit.stat_armour', '+# to Armour', 100);

const ninjaView = (): NinjaView => ({
  kind: 'missing',
  league: LeagueIdSchema.parse('Standard'),
  reason: 'disabled',
  fill: 'idle',
  fillWaitMs: null,
  storeReason: null,
});

/** Fresh stranger asks in chaos, close together so the MAD filter keeps them all. */
const LISTINGS: readonly Trade2Listing[] = Array.from({ length: 20 }, (_, n) =>
  listingOf({
    id: `l${String(n)}`,
    amount: 100 + n,
    currency: 'chaos',
    indexed: FRESH,
    account: 'Seller#2',
  }),
);

const walked = (
  input: PricingInput,
  script: readonly number[] | ((command: Command) => Answer),
) => {
  const market = typeof script === 'function' ? script : scriptedMarket(script, LISTINGS);
  const ctx = {
    rates: ratesOf({ divine: 200, exalted: 2 }),
    ninja: ninjaView(),
    rng: (): string => {
      throw new Error('the walk draws no run id');
    },
    tierTable: null,
    ownAccounts: ['Me#1'],
    nowMs: NOW_MS,
    storeWritable: true,
    runId: RUN_ID,
    state: newRunState(input, { tierTable: null }),
    gateMs: (): number => 1000,
  };
  return drive(priceWalk(input, ctx), market);
};

const excluding = (input: PricingInput, ids: readonly string[]): PricingInput => ({
  ...input,
  excludeListingIds: ids.map((id) => ListingIdSchema.parse(id)),
});

const searches = (commands: readonly Command[]): number =>
  commands.filter((command) => command.kind === 'search').length;

const fetchedIds = (commands: readonly Command[]): string[][] =>
  commands.flatMap((command) => (command.kind === 'fetch' ? [[...command.ids]] : []));

describe('priceWalk', () => {
  it('two scripted runs yield the same command sequence and the same PriceRun in one process and leave no module-level mutable state', () => {
    const input = inputOf([LIFE, CHAOS, FIRE, MANA, ARMOUR]);
    const first = walked(input, [0, 0, 0, 3, 12]);
    const second = walked(input, [0, 0, 0, 3, 12]);

    expect(second.commands).toStrictEqual(first.commands);
    expect(second.result).toStrictEqual(first.result);
    if (!first.result.ok) {
      throw new Error(`the walk refused: ${first.result.error.error}`);
    }
    expect(PriceRunSchema.parse(first.result.value)).toStrictEqual(first.result.value);
    expect(first.result.value.runId).toBe(RUN_ID);
    expect(first.result.value.status).toBe('ok');
  });

  it('rung 0 at 0, the dial at 0 and the first drop at 3 take the anchor on the drop rung and fetch its 3 ids once', () => {
    const input = inputOf([LIFE, CHAOS, FIRE, MANA, ARMOUR]);
    const { commands, result } = walked(input, [0, 0, 0, 3, 12]);
    if (!result.ok) {
      throw new Error(`the walk refused: ${result.error.error}`);
    }
    const run = result.value;

    // The anchor's fetch follows the drop rung's search at once.
    expect(commands.map((command) => command.kind)).toStrictEqual([
      'search',
      'search',
      'search',
      'search',
      'fetch',
      'search',
      'fetch',
    ]);
    const anchorIds = ['l0', 'l1', 'l2'];
    expect(fetchedIds(commands).filter((ids) => ids.join() === anchorIds.join())).toHaveLength(1);
    expect(commands[4]).toMatchObject({ kind: 'fetch', queryId: 'q4', ids: anchorIds });
    expect(run.steps.map((step) => step.kind)).toStrictEqual([
      'rung0',
      'soften',
      'soften',
      'drop',
      'drop',
    ]);
    expect(run.strictAnchor).toMatchObject({ rung: 1, total: 3 });
    expect(run.spend).toStrictEqual({ searches: 5, fetches: 2 });
  });

  it('8 non-identity stats against the totals 0, 0, 0, 0, 7 drop 2 stats on the 4th search, the 4 next droppable down to 2 active on the 5th and send no 6th', () => {
    const input = inputOf([LIFE, CHAOS, RARITY, FIRE, MANA, COLD, ARMOUR, STR]);
    const { commands, result } = walked(input, [0, 0, 0, 0, 7, 50]);
    if (!result.ok) {
      throw new Error(`the walk refused: ${result.error.error}`);
    }
    const run = result.value;

    expect(searches(commands)).toBe(5);
    expect(run.spend.searches).toBe(5);
    expect(run.steps.map((step) => [step.kind, step.mods, step.total])).toStrictEqual([
      ['rung0', 8, 0],
      ['soften', 8, 0],
      ['soften', 8, 0],
      ['drop', 6, 0],
      ['drop', 2, 7],
    ]);
    // A 0-total answer names no query id (S1 R6): the drop loop still runs over the opening rung (R18).
    expect(run.status).toBe('ok');
    expect(run.steps[3]?.dropped).toStrictEqual([CHAOS.text, FIRE.text]);
    expect(run.steps[4]?.dropped).toStrictEqual([COLD.text, STR.text, LIFE.text, RARITY.text]);
    // The held rung of 7 is priced from its one final fetch.
    expect(fetchedIds(commands)).toStrictEqual([['l0', 'l1', 'l2', 'l3', 'l4', 'l5', 'l6']]);
    expect(run.queryId).toBe('q5');
  });

  it('a soften rung whose only listing is excluded reads 0 on the tape and the dial softens again', () => {
    const input = excluding(inputOf([LIFE, CHAOS, FIRE, MANA, ARMOUR]), ['l0']);
    const { result } = walked(input, [0, 1, 0, 0, 0]);
    if (!result.ok) {
      throw new Error(`the walk refused: ${result.error.error}`);
    }

    expect(
      result.value.steps.slice(0, 3).map((step) => [step.kind, step.factor, step.total]),
    ).toStrictEqual([
      ['rung0', null, 0],
      ['soften', 0.5, 0],
      ['soften', 0.25, 0],
    ]);
  });

  it('excludeListingIds naming 2 of a soften rung of 3 ids: the tape reads 1 and the anchor page holds 1 listing', () => {
    const input = excluding(inputOf([LIFE, CHAOS, FIRE, MANA, ARMOUR]), ['l0', 'l1']);
    const { commands, result } = walked(input, [0, 3]);
    if (!result.ok) {
      throw new Error(`the walk refused: ${result.error.error}`);
    }

    expect(result.value.steps[1]).toMatchObject({ kind: 'soften', total: 1 });
    expect(fetchedIds(commands)[0]).toStrictEqual(['l2']);
  });

  it('a rung 0 with 20 ids and an unknown total holds 20 and is priced with no drop', () => {
    const fetches = scriptedMarket([], LISTINGS);
    const market = (command: Command): Answer =>
      command.kind === 'fetch'
        ? fetches(command)
        : {
            ok: true,
            value: {
              answer: {
                id: QueryIdSchema.parse('q1'),
                result: LISTINGS.map((listing) => listing.id),
                total: null,
              },
              body: command.text,
              archived: null,
              recordId: null,
            },
          };
    const { result } = walked(inputOf([LIFE, CHAOS, FIRE, MANA, ARMOUR]), market);
    if (!result.ok) {
      throw new Error(`the walk refused: ${result.error.error}`);
    }

    expect(result.value.spend.searches).toBe(1);
    expect(result.value.status).toBe('ok');
  });
});
