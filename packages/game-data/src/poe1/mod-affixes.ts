// S28 R4a: the independent check of a listing's affix mods (name, side, level, roll ranges, base and tier), of a base's own
// implicits and of whether a unique's line scales, against the generated data/poe1/mod-affixes.json and bases.json (PoB1): createModTable. The mod objects come from
// GGG, the table does not.
import { parseJson, type Result } from '@exile-workbench/contracts';
import { z } from 'zod';

const AFFIXES = 'data/poe1/mod-affixes.json';
const BASES = 'data/poe1/bases.json';

const RollSchema = z.tuple([z.number(), z.number()]);
// `[P or S, level, group, weight keys, rolls by trade hash, rolls of the row, table]` (scripts/gen-poe1-tiers.mjs).
const RowSchema = z.tuple([
  z.enum(['P', 'S']),
  z.number(),
  z.string(),
  z.array(z.string()),
  z.record(z.string(), z.array(RollSchema)),
  z.array(RollSchema),
  z.string(),
]);
const AffixesSchema = z.looseObject({
  affixes: z.record(z.string(), z.array(RowSchema)),
  implicits: z.record(z.string(), z.array(z.array(z.string()))),
  // 1 = every number of the wording scales, 0 = none does (scripts/poe1-affixes.mjs scalesOf).
  scales: z.record(z.string(), z.union([z.literal(0), z.literal(1)])),
});
const BasesSchema = z.looseObject({
  bases: z.record(z.string(), z.looseObject({ tags: z.array(z.string()) })),
});

/** A roll range, low first, signs dropped. */
export type Roll = readonly [number, number];
type AffixRow = {
  readonly side: 'P' | 'S';
  readonly level: number;
  readonly group: string;
  readonly weightKeys: readonly string[];
  readonly byHash: Readonly<Record<string, readonly Roll[]>>;
  readonly rolls: readonly Roll[];
  readonly table: string;
};

/** One affix of a listing: what its header says, and each of its lines' trade stat number and roll ranges. */
export type ListedAffix = {
  readonly name: string;
  /** Null where the row names a rank, not a side (a crafted mod). */
  readonly side: 'P' | 'S' | null;
  /** Null = not checked (a crafted mod's rank, an essence mod's 0). */
  readonly tier: number | null;
  readonly level: number;
  readonly crafted: boolean;
  readonly lines: readonly {
    /** Null where the site names the stat by its supporting gem. */
    readonly statNumber: string | null;
    readonly rolls: readonly Roll[];
  }[];
};

type ListedBase = {
  readonly baseType: string;
  readonly itemLevel: number;
  readonly influences: readonly string[];
};

export type ModTable = {
  /** The affix's side, or the mismatch that refuses the listing. */
  readonly affix: (affix: ListedAffix, base: ListedBase) => Result<'P' | 'S', string>;
  /** Whether these lines are the base's own implicits, by their wording. */
  readonly ownImplicits: (baseType: string, lines: readonly string[]) => boolean;
  /** Whether the numbers of a unique's line scale, by its wording; null where PoB does not say. */
  readonly scales: (text: string) => boolean | null;
};

/** Whether `wanted` stands in `held` in its order: the row leaves a text's fixed numbers out. */
const isWithin = (wanted: readonly Roll[], held: readonly Roll[]): boolean => {
  let at = 0;
  for (const roll of held) {
    const next = wanted[at];
    if (next !== undefined && next[0] === roll[0] && next[1] === roll[1]) {
      at += 1;
    }
  }
  return at === wanted.length;
};

const rolling = (rolls: readonly Roll[]): readonly Roll[] =>
  rolls.filter(([low, high]) => low < high);

const sameRolls = (a: readonly Roll[], b: readonly Roll[]): boolean =>
  a.length === b.length &&
  a.every(([low, high], i) => {
    const other = b[i];
    return other !== undefined && other[0] === low && other[1] === high;
  });

/**
 * Each line's stat is one of the row's, its rolls in that stat's. PoB's trade hash of a local stat is not the site's (local
 * physical damage, a weapon's freeze chance): such a line takes a stat no other line names whose rolling ranges are exactly
 * its own. A supporting gem's line takes such a stat with no number, its gem level among the row's numbers (the gem's name
 * is not read). A row with no trade hash (a crafted one) is read by its whole rolls.
 */
const linesMatch = (affix: ListedAffix, row: AffixRow): boolean => {
  const named = new Set(affix.lines.map((line) => line.statNumber));
  const unnamed = Object.entries(row.byHash).flatMap(([stat, held]) =>
    named.has(stat) ? [] : [held],
  );
  const hashed = Object.keys(row.byHash).length > 0;
  return affix.lines.every(({ statNumber, rolls }) => {
    const held = row.byHash[statNumber ?? ''];
    if (held !== undefined) {
      return held.length === 0 ? rolling(rolls).length === 0 : isWithin(rolls, held);
    }
    if (!hashed) {
      return isWithin(rolls, row.rolls);
    }
    if (isSpecial(row)) {
      return false;
    }
    if (statNumber === null) {
      return unnamed.some((other) => other.length === 0) && isWithin(rolls, row.rolls);
    }
    const own = rolling(rolls);
    return own.length > 0 && unnamed.some((other) => sameRolls(own, rolling(other)));
  });
};

const ZERO = '!';

/** Cluster jewels gate a notable by the enchant (`affliction_*`), which the base's tags do not name (scripts/gen-poe1-tiers.mjs). */
const isEnchantGate = (key: string): boolean =>
  key.includes('affliction_') && !key.startsWith('has_affliction');

const CRAFTED = 'ModMaster';
/** The tables whose rows no base's weights decide (bench, veiled and delve mods). */
const BASELESS: readonly string[] = Object.freeze([CRAFTED, 'ModVeiled', 'ModDelve']);

/** A row that rolls by its own means, not by the base: its table's, or zero weights only (an essence). */
const isSpecial = (row: AffixRow): boolean =>
  BASELESS.includes(row.table) || row.weightKeys.every((key) => key.startsWith(ZERO));

/** PoB's first matching weight key decides. */
const rollsOn = (row: AffixRow, tags: ReadonlySet<string>): boolean => {
  const first = row.weightKeys.find((key) => {
    const tag = key.replace(ZERO, '');
    return tags.has(tag) || isEnchantGate(tag);
  });
  return first !== undefined && !first.startsWith(ZERO);
};

/** The trade site's influence name as PoB's mod tag suffix (vendor/pob1 `Classes/TradeQueryRequests.lua` tradeInfluenceApiKeys). */
const INFLUENCE_TAGS: Readonly<Record<string, string>> = Object.freeze({
  shaper: 'shaper',
  elder: 'elder',
  crusader: 'crusader',
  redeemer: 'eyrie',
  hunter: 'basilisk',
  warlord: 'adjudicator',
});

/** An influence PoB does not name adds no tag, so its mods are refused as not rolling on the base. */
const tagsOf = (tags: readonly string[], influences: readonly string[]): ReadonlySet<string> => {
  const suffixes = influences.flatMap((name) => INFLUENCE_TAGS[name] ?? []);
  return new Set(['default', ...tags, ...tags.flatMap((t) => suffixes.map((s) => `${t}_${s}`))]);
};

type Tables = {
  readonly byName: ReadonlyMap<string, readonly AffixRow[]>;
  readonly byGroup: ReadonlyMap<string, readonly AffixRow[]>;
  readonly bases: ReadonlyMap<string, readonly string[]>;
  readonly implicits: ReadonlyMap<string, readonly (readonly string[])[]>;
  readonly scales: ReadonlyMap<string, 0 | 1>;
};

/** A mod's place among its group's levels the base rolls, the highest level 1. */
const tierOf = (row: AffixRow, tables: Tables, tags: ReadonlySet<string>): number => {
  const higher = (tables.byGroup.get(row.group) ?? []).filter(
    (r) => r.table === row.table && r.side === row.side && r.level > row.level && rollsOn(r, tags),
  );
  return new Set(higher.map((r) => r.level)).size + 1;
};

const refused = (affix: ListedAffix, why: string): Result<never, string> => ({
  ok: false,
  error: `affix "${affix.name}": ${why}`,
});

/** A base's name as PoB writes it, with no diacritic (the game's `Maelström Staff`). */
const plainName = (baseType: string): string => baseType.normalize('NFD').replace(/\p{M}/gu, '');

const check = (tables: Tables, affix: ListedAffix, base: ListedBase): Result<'P' | 'S', string> => {
  const tags = tables.bases.get(plainName(base.baseType));
  if (tags === undefined) {
    return refused(affix, `base ${base.baseType} is not in the PoE1 table`);
  }
  const ranged = (tables.byName.get(affix.name) ?? []).filter(
    (row) =>
      (row.table === CRAFTED) === affix.crafted &&
      (affix.side === null || row.side === affix.side) &&
      row.level === affix.level &&
      linesMatch(affix, row),
  );
  if (ranged.length === 0) {
    return refused(affix, 'no row of its name, side, level and ranges in the PoE1 table');
  }
  const held = tagsOf(tags, base.influences);
  const rolled = ranged.filter((row) => isSpecial(row) || rollsOn(row, held));
  const [side, ...more] = new Set(rolled.map((row) => row.side));
  if (side === undefined || more.length > 0) {
    return refused(affix, `does not roll on base ${base.baseType}`);
  }
  if (!affix.crafted && affix.level > base.itemLevel) {
    return refused(affix, `level ${String(affix.level)} is over the item's`);
  }
  const { tier } = affix;
  return tier === null || rolled.some((row) => isSpecial(row) || tierOf(row, tables, held) === tier)
    ? { ok: true, value: side }
    : refused(affix, `tier ${String(tier)} is not its place on base ${base.baseType}`);
};

const rowOf = (raw: z.infer<typeof RowSchema>): AffixRow => {
  const [side, level, group, weightKeys, byHash, rolls, table] = raw;
  return { side, level, group, weightKeys, byHash, rolls, table };
};

const load = (read: (relPath: string) => string | null): Tables | null => {
  const affixes = parseJson(read(AFFIXES) ?? '', AffixesSchema, AFFIXES);
  const bases = parseJson(read(BASES) ?? '', BasesSchema, BASES);
  if (!affixes.ok || !bases.ok) {
    return null;
  }
  const byName = new Map(
    Object.entries(affixes.value.affixes).map(([name, rows]) => [name, rows.map(rowOf)]),
  );
  return {
    byName,
    byGroup: Map.groupBy([...byName.values()].flat(), (row) => row.group),
    bases: new Map(Object.entries(bases.value.bases).map(([name, { tags }]) => [name, tags])),
    implicits: new Map(Object.entries(affixes.value.implicits)),
    scales: new Map(Object.entries(affixes.value.scales)),
  };
};

/** A roll line as its wording: numbers `#`, their signs out (scripts/poe1-affixes.mjs wordingOf). */
const wordingOf = (line: string): string => line.replace(/[+-]?\d+(?:\.\d+)?/g, '#');

const ordinal = (a: string, b: string): number => Number(a > b) - Number(a < b);

const sameSet = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.toSorted(ordinal).every((line, i) => line === b.toSorted(ordinal)[i]);

/** The tables read on the first check and kept; unreadable, every affix is refused and no implicit is the base's own. */
export const createModTable = (read: (relPath: string) => string | null): ModTable => {
  let tables: Tables | null | undefined;
  const held = (): Tables | null => {
    tables = tables === undefined ? load(read) : tables;
    return tables;
  };
  return {
    affix: (affix, base) => {
      const now = held();
      return now === null
        ? refused(affix, 'the PoE1 affix table is unreadable')
        : check(now, affix, base);
    },
    ownImplicits: (baseType, lines) => {
      const wordings = lines.map(wordingOf);
      return (held()?.implicits.get(plainName(baseType)) ?? []).some((own) =>
        sameSet(own, wordings),
      );
    },
    scales: (text) => {
      const scale = held()?.scales.get(wordingOf(text).replaceAll('\n', ' '));
      return scale === undefined ? null : scale === 1;
    },
  };
};
