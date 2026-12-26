// The vanish truth of rule v2 (S18 R31, R32): which asks of a check's page a later search of the same body proves gone, and whether asks at or under our answer vanish more often than dearer ones.
import { z } from 'zod';
import { ChaosSchema, parseJson, type Chaos } from '@exile-workbench/contracts';
import { beatsChance, chanceOf, shuffledOf, type Chance, type ShuffleRule } from './chance.ts';
import { armOf, assertOnePool, headOf, thenBy, type CheckHead, type Pooled } from './grade.ts';
import { collect, counted, itemName, type GradedCheck, type Verdict } from './pairs.ts';

/** A graded check with its archived page and the first later search of the same body (`RepeatCandidate`). */
export type RepeatIn = {
  readonly check: GradedCheck;
  readonly body: string | null;
  /** JSON `[id, chaos][]` of the strangers the check priced. */
  readonly asks: string | null;
  readonly pageTs: number | null;
  /** JSON `id[]` in the page's order, null when the archive holds no such search. */
  readonly page: string | null;
  readonly laterTs: number | null;
  readonly later: string | null;
  /** The later search answered its whole market, so an ask it lacks is gone with no witness. */
  readonly laterWhole: boolean | null;
};

type PageAsk = { readonly chaos: Chaos; readonly gone: boolean };

/** One check's page: each ask a later search decides, and whether it is gone. */
export type PagePair = Pooled & {
  /** The id of the truth rule that made it. */
  readonly rule: string;
  readonly checkId: number;
  readonly category: string | null;
  readonly item: string;
  readonly low: number;
  readonly asks: readonly PageAsk[];
};

type Tally = { readonly asks: number; readonly vanished: number };

type Level = 'up to 1x' | '1-2x' | '2-4x' | 'over 4x';

export type PageGrade =
  | { readonly n: number; readonly decided: false; readonly chance?: Chance }
  | {
      readonly n: number;
      readonly decided: true;
      readonly chance: Chance;
      /** The asks by their price over our answer. */
      readonly levels: Readonly<Record<Level, Tally>>;
    };

export type PageRow = CheckHead & {
  readonly upToLow: Tally;
  readonly overLow: Tally;
};

const COUNTS = ['noSearch', 'notRepeated', 'overlap', 'uniform', 'oneSided'] as const;

const IdsSchema = z.array(z.string());
const AsksSchema = z.array(z.tuple([z.string(), ChaosSchema.nullable()]));

/** A column our own loader wrote: a text that does not parse is a bug, never a page with no ask. */
const columnOf = <T>(text: string | null, schema: z.ZodType<T>, name: string): T => {
  const parsed = parseJson(text ?? '', schema, name);
  if (!parsed.ok) {
    throw new Error(`${name}: ${parsed.error.issues.map((i) => i.message).join('; ')}`);
  }
  return parsed.value;
};

// One witness may be an ask its seller made cheap since: it proves nothing about how far the later page reaches.
const WITNESSES = 2;

/**
 * R31: the asks the later search decides. A later page cut off by the page limit decides an ask only when it reaches past
 * that ask's price: two asks the first page ranks as dearer must still be listed after every still-listed ask at or under
 * the price. trade2 orders equal prices at random, so an ask ranked after it at its own price proves nothing.
 */
export const decidedAsks = (input: {
  readonly asks: readonly (readonly [string, Chaos | null])[];
  readonly page: readonly string[];
  readonly later: readonly string[];
  readonly whole: boolean;
}): readonly PageAsk[] => {
  const place = new Map(input.later.map((id, i) => [id, i]));
  const rank = new Map(input.page.map((id, i) => [id, i]));
  const ranked = input.asks.flatMap(([id, chaos]) => {
    const at = rank.get(id);
    return at === undefined || chaos === null || chaos <= 0 ? [] : [{ id, chaos, at }];
  });
  const price = new Map(ranked.map((a) => [a.id, a.chaos]));
  const listed = input.page.flatMap((id, at) => {
    const later = place.get(id);
    return later === undefined ? [] : [{ at, later, chaos: price.get(id) }];
  });
  const reached = (ask: (typeof ranked)[number]): boolean => {
    const dearerFrom = Math.min(
      ...ranked.filter((b) => b.chaos > ask.chaos && b.at > ask.at).map((b) => b.at),
    );
    const isDearer = (l: (typeof listed)[number]): boolean =>
      l.at >= dearerFrom && (l.chaos === undefined || l.chaos > ask.chaos);
    const cheapEnd = Math.max(-1, ...listed.filter((l) => !isDearer(l)).map((l) => l.later));
    return listed.filter((l) => isDearer(l) && l.later > cheapEnd).length >= WITNESSES;
  };
  return ranked
    .filter((a) => input.whole || reached(a))
    .map((a) => ({ chaos: a.chaos, gone: !place.has(a.id) }));
};

const tallyOf = (asks: readonly PageAsk[]): Tally => ({
  asks: asks.length,
  vanished: asks.filter((a) => a.gone).length,
});

const sidesOf = (
  pair: Pick<PagePair, 'asks' | 'low'>,
): { readonly upTo: Tally; readonly over: Tally } => ({
  upTo: tallyOf(pair.asks.filter((a) => a.chaos <= pair.low)),
  over: tallyOf(pair.asks.filter((a) => a.chaos > pair.low)),
});

/** A page whose asks all share one label, or all sit on one side of our answer, says nothing on where asks vanish. */
const silentOf = (pair: PagePair): 'uniform' | 'oneSided' | null => {
  const { asks, vanished } = tallyOf(pair.asks);
  if (vanished === 0 || vanished === asks) {
    return 'uniform';
  }
  const { upTo, over } = sidesOf(pair);
  return upTo.asks === 0 || over.asks === 0 ? 'oneSided' : null;
};

/** R31, R32: one pair per check whose page a later search decides, no stretch of time of one search used twice in an arm. */
export const repeatPairs = (
  rows: readonly RepeatIn[],
  rule: { readonly id: string },
): {
  readonly pairs: readonly PagePair[];
  readonly counts: Readonly<Record<string, number>>;
} => {
  const usedUntil = new Map<string, number>();
  const verdictOf = (row: RepeatIn): Verdict<PagePair> => {
    if (row.pageTs === null) {
      return counted('noSearch');
    }
    if (row.laterTs === null) {
      return counted('notRepeated');
    }
    const arm = armOf(row.check.rulesV);
    const key = `${arm} ${row.body ?? ''}`;
    if (row.pageTs < (usedUntil.get(key) ?? 0)) {
      return counted('overlap');
    }
    usedUntil.set(key, row.laterTs);
    const pair: PagePair = {
      rule: rule.id,
      arm,
      checkId: row.check.id,
      category: row.check.category,
      item: itemName(row.check.itemText),
      low: row.check.low,
      asks: decidedAsks({
        asks: columnOf(row.asks, AsksSchema, 'CheckAsks'),
        page: columnOf(row.page, IdsSchema, 'SearchPage'),
        later: columnOf(row.later, IdsSchema, 'LaterSearchPage'),
        whole: row.laterWhole === true,
      }),
    };
    const silent = silentOf(pair);
    return silent === null ? { pair } : counted(silent);
  };
  const inTime = rows.toSorted((a, b) =>
    thenBy((a.pageTs ?? 0) - (b.pageTs ?? 0), a.check.id - b.check.id),
  );
  return collect(inTime, COUNTS, verdictOf);
};

const rateOf = (t: Tally): number => t.vanished / t.asks;

const gapOf = (pair: Pick<PagePair, 'asks' | 'low'>): number => {
  const { upTo, over } = sidesOf(pair);
  return rateOf(upTo) - rateOf(over);
};

/**
 * R32: the vanish rate of asks at or under our answer minus that of dearer asks, each page compared with itself and
 * weighted by its two sides (Mantel-Haenszel). 0 = the answer splits nothing, 1 = everything up to it sold and nothing over it.
 */
export const pageScore = (pairs: readonly Pick<PagePair, 'asks' | 'low'>[]): number => {
  let sum = 0;
  let weights = 0;
  for (const pair of pairs) {
    const { upTo, over } = sidesOf(pair);
    if (upTo.asks > 0 && over.asks > 0) {
      const weight = (upTo.asks * over.asks) / (upTo.asks + over.asks);
      sum += weight * gapOf(pair);
      weights += weight;
    }
  }
  return weights === 0 ? 0 : sum / weights;
};

const levelOf = (ratio: number): Level => {
  if (ratio <= 1) {
    return 'up to 1x';
  }
  if (ratio <= 2) {
    return '1-2x';
  }
  return ratio <= 4 ? '2-4x' : 'over 4x';
};

const levelsOf = (pairs: readonly PagePair[]): Readonly<Record<Level, Tally>> => {
  const asks = pairs.flatMap((p) => p.asks.map((a) => ({ ...a, level: levelOf(a.chaos / p.low) })));
  const at = (level: Level): Tally => tallyOf(asks.filter((a) => a.level === level));
  return {
    'up to 1x': at('up to 1x'),
    '1-2x': at('1-2x'),
    '2-4x': at('2-4x'),
    'over 4x': at('over 4x'),
  };
};

/** Which asks of a page vanished, drawn at random: the prices and the number gone stay. */
const relabelled = (pair: PagePair, rng: () => number): PagePair => {
  const gone = shuffledOf(
    pair.asks.map((a) => a.gone),
    rng,
  );
  return { ...pair, asks: pair.asks.map((a, i) => ({ ...a, gone: gone[i] === true })) };
};

/** The grade of one arm's pages, decided from `bar` pages and only when the score beats its shuffles (R33). */
export const pageGradeOf = (
  pairs: readonly PagePair[],
  bar: number,
  shuffle: ShuffleRule,
): PageGrade => {
  assertOnePool('pageGradeOf', pairs);
  const n = pairs.length;
  if (n < bar || n === 0) {
    return { n, decided: false };
  }
  const chance = chanceOf(
    pageScore(pairs),
    (rng) => pageScore(pairs.map((p) => relabelled(p, rng))),
    shuffle,
  );
  return beatsChance(chance, shuffle)
    ? { n, decided: true, chance, levels: levelsOf(pairs) }
    : { n, decided: false, chance };
};

/** Up to `n` pages, the ones that speak most against our answer first, ties by check id. */
export const worstPages = (pairs: readonly PagePair[], n: number): readonly PageRow[] =>
  pairs
    .toSorted((a, b) => thenBy(gapOf(a) - gapOf(b), a.checkId - b.checkId))
    .slice(0, n)
    .map((p) => ({
      ...headOf(p),
      upToLow: sidesOf(p).upTo,
      overLow: sidesOf(p).over,
    }));
