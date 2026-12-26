// S13 R39: the PoE2 pseudo listing reader over plain tables: a foreign trade2 listing's own mods folded into the
// pseudo totals by EE2's pseudo rules (the port of `Ladder/Suggest/Poe2PseudoListingReader.cs`, its behaviour).
import { z } from 'zod';
import type { StatFilter } from '../types.ts';
import { strippedTradeId } from './body.ts';
import { rollOfLine, type ListingLike, type PseudoReader } from './listing-read.ts';
import type { Element, PseudoRuleData, PseudoStatLine, PseudoTables } from './pseudo-tables.ts';

const TO_ALL_RES = 'to_all_res';
/** R39: the oracle's arrays plus `runeMods`: trade2's pseudo totals count a socketed rune (pricer wiki trade2.md). */
const FOLD_ARRAYS = [
  'explicitMods',
  'implicitMods',
  'enchantMods',
  'veiledMods',
  'runeMods',
] as const;

type Wordings = {
  readonly matchers: readonly { readonly re: RegExp; readonly negate: boolean }[];
  readonly inverted: boolean;
};

const SIGNED_DECIMAL = String.raw`(-?[0-9]+(?:\.[0-9]+)?)`;

/** The trimmed wording escaped, each `#` a signed decimal, anchored (`Ladder/Offline/StatIndex.cs:112`). */
const compile = (wording: string): RegExp => {
  const escaped = wording.trim().replace(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);
  return new RegExp(`^${escaped.replaceAll('#', SIGNED_DECIMAL)}$`);
};

/** `[Tag|shown text]` to its shown text, `[text]` to its text (`BuildDemand/WornItemStats.cs:83`). */
const stripMarkup = (line: string): string =>
  line.replace(/\[([^[\]|]*)\|([^[\]]*)\]/g, '$2').replace(/\[([^[\]|]*)\]/g, '$1');

const ItemSchema = z.looseObject({});
const ModsSchema = z.array(z.unknown()).catch([]);
const ModSchema = z.looseObject({ hash: z.string(), description: z.string() });

type ReaderState = {
  readonly tables: PseudoTables;
  readonly kept: { readonly id: string; readonly rule: PseudoRuleData }[];
  readonly refByTradeId: Map<string, string>;
  readonly wordings: Map<string, Wordings>;
};

/** The first stat to name a trade id keeps it. */
const register = (line: PseudoStatLine, wordings: Map<string, Wordings>): void => {
  const compiled: Wordings = {
    matchers: line.matchers.map((m) => ({ re: compile(m.text), negate: m.negate })),
    inverted: line.inverted,
  };
  for (const id of line.tradeIds) {
    if (!wordings.has(id)) {
      wordings.set(id, compiled);
    }
  }
};

/** A `pseudo.*` stat of the run: its rule by statRef, kept when one feeder has a trade id a listing can carry. */
const keepRule = (stat: StatFilter, id: string, state: ReaderState): void => {
  if (state.kept.some((entry) => entry.id === id)) {
    return;
  }
  const { tables } = state;
  const rule = tables.rules.find((r) => r.pseudo === stat.statRef);
  const feeders =
    rule?.stats.flatMap((s) => tables.statByRef(s.ref).filter((line) => line.ref === s.ref)) ?? [];
  if (rule === undefined || !feeders.some((line) => line.tradeIds.length > 0)) {
    return;
  }
  for (const line of feeders) {
    for (const tradeId of line.tradeIds) {
      if (!state.refByTradeId.has(tradeId)) {
        state.refByTradeId.set(tradeId, line.ref);
      }
    }
    register(line, state.wordings);
  }
  state.kept.push({ id, rule });
};

/** A non-pseudo stat signs the oracle's hashed rolls through its own wordings (`CountOracle.cs:211-213`). */
const keepWordings = (stat: StatFilter, id: string, state: ReaderState): void => {
  for (const line of state.tables.statByRef(stat.statRef)) {
    if (line.ref === stat.statRef && line.tradeIds.includes(id)) {
      register(line, state.wordings);
    }
  }
};

type Source = { readonly ref: string; readonly value: number };

/** `to_all_res`: the all-element sources plus the weakest of fire, cold, lightning; a zero total is none. */
const allResistances = (
  sources: readonly Source[],
  elements: PseudoTables['elements'],
): number | null => {
  let all = 0;
  const by: Record<Element, number> = { fire: 0, cold: 0, lightning: 0 };
  for (const { ref, value } of sources) {
    const of = elements.get(ref) ?? [];
    if (of.length === 3) {
      all += value;
    } else {
      for (const element of of) {
        by[element] += value;
      }
    }
  }
  const total = all + Math.min(by.fire, by.cold, by.lightning);
  return total === 0 ? null : total;
};

/** `filterPseudo`'s sum for one rule: null when no line fed it or a required feeder is absent. */
const fold = (
  rule: PseudoRuleData,
  lines: readonly Source[],
  elements: PseudoTables['elements'],
): number | null => {
  const sources = lines.flatMap(({ ref, value }) => {
    const info = rule.stats.find((s) => s.ref === ref);
    return info === undefined ? [] : [{ ref, value: value * info.multiplier }];
  });
  if (
    sources.length === 0 ||
    rule.stats.some((s) => s.required && !sources.some((src) => src.ref === s.ref))
  ) {
    return null;
  }
  return rule.group === TO_ALL_RES
    ? allResistances(sources, elements)
    : sources.reduce((sum, src) => sum + src.value, 0);
};

/** `Flips`: the first wording matching the markup-stripped line is `negate`, XOR the stat is `trade.inverted`. */
const flipsOf =
  (state: ReaderState) =>
  (id: string, description: string): boolean => {
    const wordings = state.wordings.get(id);
    if (wordings === undefined) {
      return false;
    }
    const text = stripMarkup(description).trim();
    const negate = wordings.matchers.find((m) => m.re.test(text))?.negate === true;
    return negate !== wordings.inverted;
  };

/** The listing's mods as (stat ref, signed roll); an id no kept rule names, or a line with no number, feeds none. */
const linesOf = (
  listing: ListingLike,
  state: ReaderState,
  flips: PseudoReader['flips'],
): Source[] => {
  const item = ItemSchema.safeParse(listing.item);
  if (!item.success) {
    return [];
  }
  return FOLD_ARRAYS.flatMap((key) => ModsSchema.parse(item.data[key])).flatMap((mod) => {
    const parsed = ModSchema.safeParse(mod);
    if (!parsed.success || parsed.data.hash === '') {
      return [];
    }
    const { hash, description } = parsed.data;
    const tradeId = hash.startsWith('stat.') ? hash.slice('stat.'.length) : hash;
    const ref = state.refByTradeId.get(tradeId);
    const roll = rollOfLine(description);
    if (ref === undefined || roll === null) {
      return [];
    }
    return [{ ref, value: flips(tradeId, description) ? -roll : roll }];
  });
};

/** R39: the reader of one run's stats over the tables (the old `Of`, `Poe2PseudoListingReader.cs:54-88`). */
export const pseudoReaderOf = (
  stats: readonly StatFilter[],
  tables: PseudoTables,
): PseudoReader => {
  const state: ReaderState = { tables, kept: [], refByTradeId: new Map(), wordings: new Map() };
  for (const stat of stats) {
    const [only, ...more] = stat.tradeIds;
    if (only !== undefined && more.length === 0) {
      const id = strippedTradeId(only);
      if (id.startsWith('pseudo.')) {
        keepRule(stat, id, state);
      } else {
        keepWordings(stat, id, state);
      }
    }
  }
  const flips = flipsOf(state);
  return {
    folds: new Set(state.kept.map((entry) => entry.id)),
    totalOf: (listing, id) => {
      const rule = state.kept.find((entry) => entry.id === id)?.rule;
      return rule === undefined
        ? null
        : fold(rule, linesOf(listing, state, flips), tables.elements);
    },
    flips,
  };
};
