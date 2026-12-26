// The rows of the PoE2 data supplement (S6 R14, amended 13.12.2026), by EE2's own rules (vendor/ee2/dataParser/src/services/nd_builder_service.py): items over the recorded bases, stats over the recorded trade stats and game descriptions, less what EE2 caught up on. Exports keptRows, ndjson, and the record types.
import { mergeItems, mergeStats, rowText } from '../../packages/game-data/build/supplement.ts';
import { ordinal } from '../poe1-affixes.mjs';
import { matchersOf } from './poe2-stat-lines.mjs';

/** @typedef {import('./poe2-stat-lines.mjs').StatDescription} StatDescription */
/** @typedef {import('./poe2-stat-lines.mjs').Matcher} Matcher */
/** @typedef {{ category: string, tags: string[], w: number, h: number, ar: number, ev: number, es: number }} BaseInfo */
/** @typedef {{ uniques: [string, string][], bases: [string, string][], baseItems: Record<string, BaseInfo>, stats: [string, string][], descriptions: Record<string, StatDescription> }} Recorded */
/** @typedef {{ ref: string, dp?: true, better: number, matchers: Matcher[], trade: { ids: Record<string, string[]>, option?: true, inverted?: true }, id?: string }} Stat */
/** @typedef {{ resolve: { strat: 'select', test: (string | null)[] }, stats: Stat[] } | Stat} Line */
/** @typedef {{ refName?: string, namespace: string, unique?: { base: string }, tags?: string[], w?: number, h?: number }} Item */
/** @typedef {{ name: string, why: string }} Skip */

// EE2's own value where it has no picture of an item (image_provider.py NOT_FOUND).
const NO_ICON = '%NOT_FOUND%';

/** @param {BaseInfo} base */
const armourOf = ({ ar, ev, es }) => {
  const rolls = Object.entries({ ar, ev, es }).filter(([, v]) => v !== 0);
  return rolls.length === 0
    ? {}
    : { armour: Object.fromEntries(rolls.map(([k, v]) => [k, [v, v]])) };
};

/** @param {Recorded} recorded @param {ReadonlyMap<string, Item>} known EE2's ITEM rows by name */
const itemRows = (recorded, known) => {
  /** @type {Item[]} */ const rows = [];
  /** @type {Skip[]} */ const skipped = [];
  const items = new Map(known);
  for (const [name, group] of recorded.bases) {
    const base = recorded.baseItems[name];
    if (base === undefined) {
      skipped.push({ name, why: 'no base item of this name in the game data' });
      continue;
    }
    const gem = group === 'gem' && !name.startsWith('Uncut');
    const row = {
      name,
      refName: name,
      namespace: gem ? 'GEM' : 'ITEM',
      icon: NO_ICON,
      tags: base.tags,
      craftable: { category: base.category },
      w: base.w,
      h: base.h,
      ...armourOf(base),
      ...(gem ? { gem: { awakened: false, transfigured: false } } : {}),
    };
    rows.push(row);
    if (!gem) {
      items.set(name, row);
    }
  }
  for (const [name, base] of recorded.uniques) {
    const on = items.get(base);
    if (on === undefined) {
      skipped.push({ name: `${name} / ${base}`, why: 'its base is in neither table' });
      continue;
    }
    rows.push({
      ...{ name, refName: name, namespace: 'UNIQUE', unique: { base }, icon: NO_ICON },
      ...{ tags: on.tags ?? [], w: on.w ?? 1, h: on.h ?? 1 },
    });
  }
  return { rows, skipped };
};

// ------------------------------------------------------------------ stats

/** A trade text as EE2's ref: no plus before a rolled percent, no bracketed note. @param {string} text */
const refOf = (text) => text.replaceAll('+#%', '#%').replace(/ \(.*\)/g, '');
/** @param {string} id */
const typeOf = (id) => id.slice(0, id.indexOf('.'));

/**
 * The option stats written, by hash: the affinities 1.0 brought, and two of upstream's (known_stats.py VALUE_TO_REF)
 * whose values EE2's table lacks. Upstream leaves the Ultimatum wagers out on purpose.
 * @type {Readonly<Record<string, { ref: string, better: number, id?: string }>>}
 */
const OPTION_STATS = Object.freeze({
  1867001943: { ref: 'Grants Lesser # Affinity', better: 0 },
  3850797892: { ref: 'Grants Moderate # Affinity', better: 0 },
  2541588780: { ref: 'Grants Greater # Affinity', better: 0 },
  2954116742: { ref: 'Allocates #', better: 0, id: 'mod_granted_passive_hash' },
  2422708892: {
    ref: 'Passives in Radius of # can be Allocated\nwithout being connected to your tree',
    better: 1,
    id: 'local_unique_jewel_disconnected_passives_can_be_allocated_around_keystone_hash',
  },
});

/**
 * Stats of one text the item's category tells apart, as upstream's own `select` lines do (null = every other item; a
 * text stands on one line only). A member is a game stat id.
 * @type {readonly { members: readonly (readonly [string, string | null])[] }[]}
 */
const BY_CATEGORY = Object.freeze([
  {
    members: [
      ['local_critical_strike_chance_+%', 'WEAPON'],
      ['critical_strike_chance_+%', null],
    ],
  },
]);

/**
 * Stats of one text nothing in a copy tells apart: one stat with every trade id (upstream's group_trade_stats), so the
 * search asks for any of them. A caster mod's id is no class of its item: the unique staff Dusk Vigil carries the wand
 * one. The ignite durations are an implicit and an explicit; Byrnabas grants one of two skills of the same name; the
 * chance to inflict Exposure is a fire and a lightning stat. EE2 may hold a part of a set: its stat takes the others' ids. A
 * member is a game stat id, or the trade id's own name where the game data gives none.
 * @type {readonly (readonly string[])[]}
 */
const ANY_OF = Object.freeze([
  [
    'staff_mod_all_spell_damage_+%_final',
    'wand_mod_all_spell_damage_+%_final',
    'foci_mod_all_spell_damage_+%_final',
  ],
  ['staff_mod_fire_spell_damage_+%_final', 'wand_mod_fire_spell_damage_+%_final'],
  ['master_at_arms_ignite_duration_+%_final', 'local_blackfire_implicit_ignite_duration_+%_final'],
  ['byrnabas_tornado_cold', 'byrnabas_tornado_lightning'],
  ['base_inflict_fire_exposure_on_hit_%_chance', 'base_inflict_lightning_exposure_on_hit_%_chance'],
]);
/**
 * EE2 reads a roll together with its sign as one `#`, so a `+#` or `-#` of a line would match nothing: the plus drops,
 * and a minus the game always prints ("-# seconds to ...") turns the roll back to the trade site's positive one.
 * @param {Matcher} m @returns {Matcher}
 */
const unsigned = (m) => {
  const string = m.string.replaceAll('+#', '#');
  return m.negate !== true && string.startsWith('-#')
    ? { ...m, string: string.slice(1), negate: true }
    : { ...m, string };
};

/**
 * A trade text's matchers. `inverted` (upstream's TRADE_INVERTED): the trade site words the stat by its lessening line
 * ("#% reduced ... taken"), so the number it lists is the roll with its sign turned. Where that line is the only one,
 * it just shows the roll without its sign.
 * @param {string} text @param {StatDescription | undefined} description
 */
const readMatchers = (text, description) => {
  const own = unsigned({ string: refOf(text) });
  const read = description === undefined ? { matchers: [], dp: false } : matchersOf(description);
  const turned = read.matchers.some((m) => m.string === own.string && m.negate === true);
  const alone = turned && read.matchers.every((m) => m.negate === true);
  const matchers = read.matchers.map(({ negate, ...m }) =>
    unsigned(alone || negate === undefined ? m : { ...m, negate }),
  );
  return {
    dp: read.dp,
    inverted: turned && !alone,
    matchers: matchers.some((m) => m.string === own.string) ? matchers : [own, ...matchers],
  };
};
/** @param {string[]} ids @returns {Record<string, string[]>} */
const idsByType = (ids) =>
  Object.fromEntries(ids.toSorted(ordinal).map((id) => [typeOf(id), [id]]));

/** One stat of its trade ids: EE2's stat with only its missing types, else a new one. @param {{ text: string, ids: string[] }} listed @param {StatDescription | undefined} description @param {Stat | undefined} known @returns {Stat} */
const statOf = ({ text, ids }, description, known) => {
  if (known !== undefined) {
    return { ...known, trade: { ...known.trade, ids: idsByType(ids) } };
  }
  const { matchers, dp, inverted } = readMatchers(text, description);
  const id = description?.ids[0];
  return {
    ...{ ref: refOf(text), ...(dp ? { dp: /** @type {const} */ (true) } : {}) },
    better: inverted ? -1 : 1,
    matchers,
    trade: { ids: idsByType(ids), ...(inverted ? { inverted: /** @type {const} */ (true) } : {}) },
    ...(id === undefined ? {} : { id }),
  };
};

/** @param {[string, string][]} entries @param {Skip[]} skipped @returns {Stat[]} */
const optionRows = (entries, skipped) =>
  Object.entries(OPTION_STATS).flatMap(([hash, { ref, better, id }]) => {
    const mine = entries.filter(([tradeId]) => tradeId.includes(`stat_${hash}|`));
    /** @type {Map<string, Matcher>} */ const matchers = new Map();
    for (const [tradeId, text] of mine) {
      const value = Number(tradeId.split('|')[1]);
      const seen = matchers.get(text);
      if (seen !== undefined && seen.value !== value) {
        skipped.push({ name: `${tradeId} ${text}`, why: 'a second value of one text' });
      } else {
        matchers.set(text, { string: text, value });
      }
    }
    const ids = [...new Set(mine.map(([tradeId]) => tradeId.split('|')[0] ?? ''))];
    const sorted = [...matchers.values()].toSorted((a, b) => (a.value ?? 0) - (b.value ?? 0));
    return sorted.length === 0
      ? []
      : [
          {
            ...{ ref, better, matchers: sorted, trade: { ids: idsByType(ids), option: true } },
            ...(id === undefined ? {} : { id }),
          },
        ];
  });

/** A stat's game id, or its trade id without the mod type. @param {Stat} stat */
const nameOf = (stat) => {
  const tradeId = Object.values(stat.trade.ids).flat()[0] ?? '';
  return stat.id ?? tradeId.slice(tradeId.indexOf('.') + 1);
};

/** Each ANY_OF set with a missing row as one stat, EE2's own members in it, its ids listed per mod type. @param {Stat[]} rows @param {ReadonlyMap<string, Stat>} theirs EE2's stats by name @returns {Stat[]} */
const joined = (rows, theirs) => {
  const byName = new Map(rows.map((r) => [nameOf(r), r]));
  const sets = ANY_OF.filter((names) => names.some((n) => byName.has(n))).map((names) =>
    names.flatMap((n) => byName.get(n) ?? theirs.get(n) ?? []),
  );
  const inSet = new Set(sets.flat());
  const one = sets.flatMap(([first, ...others]) => {
    if (first === undefined) {
      return [];
    }
    const ids = [first, ...others].flatMap((s) => Object.values(s.trade.ids).flat());
    const types = [...new Set(ids.map(typeOf))].toSorted(ordinal);
    const listed = Object.fromEntries(types.map((t) => [t, ids.filter((id) => typeOf(id) === t)]));
    return [{ ...first, trade: { ...first.trade, ids: listed } }];
  });
  return [...one, ...rows.filter((r) => !inSet.has(r))];
};

/** @param {Stat[]} rows @param {readonly Stat[]} known EE2's stats @returns {Line[]} */
const grouped = (rows, known) => {
  const mine = new Map(rows.map((r) => [nameOf(r), r]));
  const theirs = new Map(known.map((s) => [nameOf(s), s]));
  const groups = BY_CATEGORY.flatMap(({ members }) => {
    const present = members.flatMap(([name, test]) => {
      const stat = mine.get(name) ?? theirs.get(name);
      return stat === undefined ? [] : [{ stat, test }];
    });
    return present.length > 1 && members.some(([name]) => mine.has(name))
      ? [
          {
            resolve: { strat: /** @type {const} */ ('select'), test: present.map((p) => p.test) },
            stats: present.map((p) => p.stat),
          },
        ]
      : [];
  });
  const inGroup = new Set(groups.flatMap((g) => g.stats));
  return [
    ...groups,
    ...joined(
      rows.filter((r) => !inGroup.has(r)),
      theirs,
    ),
  ];
};
/** @param {Recorded} recorded @param {readonly Stat[]} known EE2's stats */
const statRows = (recorded, known) => {
  /** @type {Skip[]} */ const skipped = [];
  const ofHash = new Map(
    known.flatMap((s) =>
      Object.values(s.trade.ids)
        .flat()
        .map((id) => /** @type {const} */ ([id.slice(id.indexOf('.') + 1), s])),
    ),
  );
  /** @type {Map<string, { text: string, ids: string[] }>} */ const stats = new Map();
  const options = recorded.stats.filter(([id]) => id.includes('|'));
  for (const [id, text] of options) {
    if (!Object.keys(OPTION_STATS).some((hash) => id.includes(`stat_${hash}|`))) {
      skipped.push({ name: `${id} ${text}`, why: 'an option stat with no known line on an item' });
    }
  }
  for (const [id, text] of recorded.stats.filter(([tradeId]) => !tradeId.includes('|'))) {
    const key = id.slice(id.indexOf('.') + 1);
    const stat = stats.get(key) ?? { text, ids: [] };
    stat.ids.push(id);
    stats.set(key, stat);
  }
  const rows = [...stats].map(([key, stat]) =>
    statOf(stat, recorded.descriptions[key.replace('stat_', '')], ofHash.get(key)),
  );
  return { rows: [...grouped(rows, known), ...optionRows(options, skipped)], skipped };
};

// ------------------------------------------------------------------ what goes in

/** @param {readonly unknown[]} rows */
export const ndjson = (rows) => rows.map((r) => `${rowText(r)}\n`).join('');
/** @param {Item} row */
const itemKey = (row) => [row.namespace, row.refName, row.unique?.base ?? ''].join('\u0000');
/** @param {Line} line */
const statKey = (line) => String('stats' in line ? line.stats[0]?.ref : line.ref);

/** The rows that go in under EE2's, as the merge itself says: one EE2 caught up on, or one that fits no EE2 line, is left out. @param {Recorded} recorded @param {import('./poe2-supplement-record.mjs').Ee2} ee2 */
export const keptRows = (recorded, ee2) => {
  // The first row of a name is the one EE2 reads.
  const named = new Map(
    ee2.rows
      .filter((r) => r.namespace === 'ITEM')
      .toReversed()
      .map((r) => [String(r.refName), r]),
  );
  const items = itemRows(recorded, named);
  const stats = statRows(recorded, ee2.flat);
  const itemList = items.rows.toSorted((a, b) => ordinal(itemKey(a), itemKey(b)));
  const statList = stats.rows.toSorted((a, b) => ordinal(statKey(a), statKey(b)));
  const merged = mergeStats(ee2.stats, ndjson(statList));
  return {
    items: mergeItems(ee2.items, ndjson(itemList)).kept.flatMap((i) => itemList[i] ?? []),
    stats: merged.kept.flatMap((i) => statList[i] ?? []),
    merged: merged.text,
    skipped: [
      ...items.skipped,
      ...stats.skipped,
      ...merged.conflicts.map((name) => ({ name, why: 'shares a text with another EE2 stat' })),
    ],
  };
};
