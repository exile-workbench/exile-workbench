// quotePoe1Ninja (S34 R23): one agent ninja item against the PoE1 index, the old index's rules per kind (`old:
// Stash/StashPricer.cs` MatchGem, MatchUnique + CheapestUnique, MatchCluster, MatchMap's unique arm; `Api/AgentNinjaRoutes.cs`
// StashItemOf, Guess). A rule that finds no line answers `none`: no price is ever made up.
import type { AgentNinjaItem, AgentNinjaMatch } from '@exile-workbench/contracts';
import type { Poe1NinjaIndex, Poe1NinjaLine } from './agent-index.ts';
import { guessVariant } from './variant-guess.ts';

type Priced = { readonly variant: string; readonly chaos: number };

/** The answered line (null with `none`) and the lines it was chosen over, cheapest first. */
export type Poe1NinjaQuote = {
  readonly match: AgentNinjaMatch;
  readonly line: Priced | null;
  readonly candidates: readonly Priced[];
};

const NONE = { match: 'none', line: null, candidates: [] } as const satisfies Poe1NinjaQuote;

const priced = (line: Poe1NinjaLine): Priced => ({ variant: line.variant, chaos: line.chaos });

/** A line the spike guard replaced is `approx`, never `exact`: its number is the prior bodies', not this one's. */
const quoted = (line: Poe1NinjaLine | undefined): Poe1NinjaQuote =>
  line === undefined
    ? NONE
    : { match: line.spiked ? 'approx' : 'exact', line: priced(line), candidates: [] };

// ---- gems: `<level>[/<quality>][c]`, the quality omitted at 0 as poe.ninja omits it

type GemTier = { readonly level: number; readonly quality: number; readonly corrupted: boolean };

const GEM_VARIANT = /^(?<level>\d+)(?:\/(?<quality>\d+))?(?<c>c?)$/u;

const gemVariant = (t: GemTier): string =>
  String(t.level) + (t.quality > 0 ? `/${String(t.quality)}` : '') + (t.corrupted ? 'c' : '');

const gemTierOf = (variant: string): GemTier | null => {
  const groups = GEM_VARIANT.exec(variant)?.groups;
  return groups === undefined
    ? null
    : {
        level: Number(groups['level']),
        quality: Number(groups['quality'] ?? '0'),
        corrupted: groups['c'] === 'c',
      };
};

/** The higher level first, then the higher quality; the earlier line keeps a tie. */
const higherTier = (a: GemTier, b: GemTier): boolean =>
  a.level > b.level || (a.level === b.level && a.quality > b.quality);

/**
 * `nearest-lower`: the best published tier at or below the gem on BOTH axes, its corruption matched exactly (a corrupted
 * and a clean gem are different goods). Never `approx`: it is a real price for a real tier one step down.
 */
const nearestLowerGem = (lines: readonly Poe1NinjaLine[], want: GemTier): Poe1NinjaQuote => {
  let best: { readonly line: Poe1NinjaLine; readonly tier: GemTier } | null = null;
  for (const line of lines) {
    const tier = gemTierOf(line.variant);
    const fits =
      tier !== null &&
      tier.corrupted === want.corrupted &&
      tier.level <= want.level &&
      tier.quality <= want.quality;
    if (fits && (best === null || higherTier(tier, best.tier))) {
      best = { line, tier };
    }
  }
  return best === null ? NONE : { match: 'nearest-lower', line: priced(best.line), candidates: [] };
};

const quoteGem = (index: Poe1NinjaIndex, item: AgentNinjaItem): Poe1NinjaQuote => {
  const lines = index.lines('SkillGem', item.name ?? '');
  const want = {
    level: item.level ?? 0,
    quality: item.quality ?? 0,
    corrupted: item.corrupted ?? false,
  };
  const exact = lines.find((line) => line.variant === gemVariant(want));
  return exact === undefined ? nearestLowerGem(lines, want) : quoted(exact);
};

// ---- uniques and relics

/** The blocks a unique is priced from, in search order (the relic block among them: an ordinary unique may sit there). */
const UNIQUE_BLOCKS = [
  'UniqueWeapon',
  'UniqueArmour',
  'UniqueAccessory',
  'UniqueJewel',
  'UniqueFlask',
  'UniqueRelic',
  'UniqueIdol',
  'UniqueTincture',
  'ForbiddenJewel',
] as const;

const tokensOf = (variant: string): readonly string[] =>
  variant === '' ? [] : variant.split(', ');

/** 5L and 6L are the only link tokens a dense overview carries. */
const linkTokenOf = (variant: string): string | null =>
  tokensOf(variant).find((token) => token === '5L' || token === '6L') ?? null;

const linkToken = (links: number): string | null => {
  if (links >= 6) {
    return '6L';
  }
  return links === 5 ? '5L' : null;
};

/** A relic reads its own block first and then not a second time; an ordinary unique reads every unique block. */
const uniqueCandidates = (
  index: Poe1NinjaIndex,
  { name, relic }: { readonly name: string; readonly relic: boolean },
): readonly Poe1NinjaLine[] =>
  relic
    ? [
        ...index.lines('UniqueRelic', name),
        ...UNIQUE_BLOCKS.filter((b) => b !== 'UniqueRelic').flatMap((b) => index.lines(b, name)),
      ]
    : UNIQUE_BLOCKS.flatMap((b) => index.lines(b, name));

/** The lines naming the base, when any does; else the base is no discriminator for this unique. */
const byBase = (lines: readonly Poe1NinjaLine[], baseType: string): readonly Poe1NinjaLine[] => {
  const named = lines.filter((line) => tokensOf(line.variant).includes(baseType));
  return named.length > 0 ? named : lines;
};

/** The link arm; with no line of the asked link, the unlinked lines (an under-statement, never an invention). */
const byLink = (
  lines: readonly Poe1NinjaLine[],
  token: string | null,
): readonly Poe1NinjaLine[] => {
  const linked = lines.filter((line) => linkTokenOf(line.variant) === token);
  if (linked.length > 0 || token === null) {
    return linked;
  }
  return lines.filter((line) => linkTokenOf(line.variant) === null);
};

/** Cheapest first, the variant breaking a tie, so the answer never hangs on the overview's order. */
const cheapestFirst = (lines: readonly Poe1NinjaLine[]): readonly Poe1NinjaLine[] =>
  lines.toSorted((a, b) => {
    if (a.chaos !== b.chaos) {
      return a.chaos - b.chaos;
    }
    return a.variant < b.variant ? -1 : Number(a.variant > b.variant);
  });

/** The unique rules: the base, then the link, then the cheapest; several left = `name-only` with the rest as candidates. */
const uniquePool = (
  index: Poe1NinjaIndex,
  item: {
    readonly name: string;
    readonly baseType: string;
    readonly links: number;
    readonly relic: boolean;
  },
): readonly Poe1NinjaLine[] =>
  cheapestFirst(
    byLink(byBase(uniqueCandidates(index, item), item.baseType), linkToken(item.links)),
  );

const textLinesOf = (item: AgentNinjaItem): readonly string[] => [
  ...(item.text === undefined || item.text === '' ? [] : item.text.split('\n')),
  ...(item.mutated ?? []),
];

/**
 * Several lines left: the item's own text may elect one (#337), which then answers whatever it costs; an elected line the
 * guard replaced is `approx`. A guarded answered line is `approx` and never guessed.
 */
const ambiguousQuote = (
  pool: readonly Poe1NinjaLine[],
  baseType: string,
  item: AgentNinjaItem,
): Poe1NinjaQuote => {
  const [answered, ...rest] = pool;
  if (answered === undefined) {
    return NONE;
  }
  const chosen = answered.spiked ? null : guessVariant(pool, baseType, textLinesOf(item));
  if (chosen === null) {
    return {
      match: answered.spiked ? 'approx' : 'name-only',
      line: priced(answered),
      candidates: rest.map(priced),
    };
  }
  return {
    match: chosen.spiked ? 'approx' : 'variant-guessed',
    line: priced(chosen),
    candidates: pool.filter((line) => line !== chosen).map(priced),
  };
};

const isMapBase = (baseType: string): boolean => baseType === 'Map' || baseType.endsWith(' Map');

/** The request item as the old stash item read it: a unique is priced by name (else its base) and base (else its name). */
const uniqueOf = (item: AgentNinjaItem) => {
  const baseType = item.baseType ?? '';
  const name = item.name ?? '';
  return {
    name: name === '' ? baseType : name,
    baseType: baseType === '' ? name : baseType,
    links: item.links ?? 0,
    relic: item.kind === 'relic',
  };
};

const quoteUnique = (index: Poe1NinjaIndex, item: AgentNinjaItem): Poe1NinjaQuote => {
  const unique = uniqueOf(item);
  // A unique MAP is a map first: its block is UniqueMap, which the unique blocks do not search.
  if (isMapBase(unique.baseType)) {
    return quoted(index.lines('UniqueMap', unique.name)[0]);
  }
  const pool = uniquePool(index, unique);
  return pool.length > 1 ? ambiguousQuote(pool, unique.baseType, item) : quoted(pool[0]);
};

// ---- cluster jewels: the block's name is the small-passive grant, the variant `<N> passives, <ilvl bucket>`

const GRANT_PREFIX = 'Added Small Passive Skills grant: ';
/** The item levels poe.ninja prices a cluster jewel at (measured by the old service): the bucket is the largest at or below. */
const CLUSTER_ILVL_STEPS = [84, 75, 68, 50, 1] as const;

const ilvlBucket = (itemLevel: number): number =>
  CLUSTER_ILVL_STEPS.find((step) => itemLevel >= step) ?? 1;

/** `exact`, never `approx`: a jewel in its own item-level bucket is that bucket's good. */
const quoteCluster = (index: Poe1NinjaIndex, item: AgentNinjaItem): Poe1NinjaQuote => {
  const enchant = item.enchant;
  if (enchant === undefined || !(item.baseType ?? '').endsWith('Cluster Jewel')) {
    return NONE;
  }
  // The old PoB client sends the item's own enchant line, a hand-written ask the bare grant: both mean one thing.
  const grant = enchant.startsWith(GRANT_PREFIX) ? enchant.slice(GRANT_PREFIX.length) : enchant;
  const wanted = `${String(item.passives ?? 0)} passives, ${String(ilvlBucket(item.itemLevel ?? 0))}`;
  return quoted(index.lines('ClusterJewel', grant).find((line) => line.variant === wanted));
};

/** One item's quote, by its kind. */
export const quotePoe1Ninja = (index: Poe1NinjaIndex, item: AgentNinjaItem): Poe1NinjaQuote => {
  switch (item.kind) {
    case 'gem':
      return quoteGem(index, item);
    case 'cluster':
      return quoteCluster(index, item);
    case 'unique':
    case 'relic':
      return quoteUnique(index, item);
  }
};
