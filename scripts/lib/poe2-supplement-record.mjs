// The recorded inputs of the PoE2 data supplement (S6 R14, amended 13.12.2026): what the trade site's lists name and EE2's tables lack, with the game data each row needs. Exports recordOf, readEe2, answeredIds, recordText.
import { jsonOf } from '../../packages/game-data/build/supplement.ts';
import { ordinal } from '../poe1-affixes.mjs';
import { describedStats } from './poe2-stat-lines.mjs';

/** @typedef {import('./poe2-supplement.mjs').Recorded} Recorded */
/** @typedef {import('./poe2-supplement.mjs').BaseInfo} BaseInfo */
/** @typedef {import('./poe2-supplement.mjs').Stat} Stat */
/** @typedef {import('./poe2-supplement.mjs').Item} Item */
/** @typedef {{ name: string, item_class: string, inherits_from: string, inventory_width: number, inventory_height: number, tags: string[], properties: Record<string, { min: number } | undefined> }} RepoeBase */
/** @typedef {{ id: string, text: string, name?: string, type: string, flags?: { unique?: boolean } }} TradeEntry */
/** @typedef {{ result: { id: string, entries: TradeEntry[] }[] }} TradeList */
/** @typedef {{ items: TradeList, stats: TradeList, bases: Record<string, RepoeBase>, classes: Record<string, { category_id?: string }>, lua: string }} Raw */

/** @param {string} ndjson */
const linesOf = (ndjson) =>
  ndjson
    .split('\n')
    .filter((l) => l.trim() !== '')
    .map(jsonOf);

/** @typedef {Omit<Stat, 'trade'> & { trade: { ids: Stat['trade']['ids'] | null } }} AnyStat */
/** EE2's logbook factions carry `ids: null`. @param {AnyStat} stat @returns {stat is Stat} */
const hasIds = (stat) => stat.trade.ids !== null;

/** EE2's two tables, read: the item rows and each stat with trade ids. @param {{ items: string, stats: string }} texts */
export const readEe2 = ({ items, stats }) => ({
  items,
  stats,
  rows: /** @type {Item[]} */ (linesOf(items)),
  flat: /** @type {(AnyStat & { stats?: AnyStat[] })[]} */ (linesOf(stats))
    .flatMap((line) => line.stats ?? [line])
    .filter(hasIds),
});
/** @typedef {ReturnType<typeof readEe2>} Ee2 */

/** The trade ids EE2 answers: its own, and each option value of its option stats. @param {Ee2} ee2 */
export const answeredIds = (ee2) =>
  new Set(
    ee2.flat.flatMap((s) => {
      const ids = Object.values(s.trade.ids).flat();
      return s.trade.option === true
        ? [...ids, ...ids.flatMap((id) => s.matchers.map((m) => `${id}|${String(m.value)}`))]
        : ids;
    }),
  );

/**
 * The tags each parent class gives every child, the common end of their lists (`boots,armour,default`): EE2 keeps a
 * base's own tags, which the game data lists before them.
 * @param {readonly RepoeBase[]} bases
 */
const inheritedTags = (bases) => {
  /** @type {Map<string, string[]>} */ const common = new Map();
  for (const { inherits_from: parent, tags } of bases) {
    const all = `,${(common.get(parent) ?? tags).join()}`;
    const at = tags.findIndex((_, i) => all.endsWith(`,${tags.slice(i).join()}`));
    common.set(parent, at === -1 ? [] : tags.slice(at));
  }
  return common;
};

/** @param {Raw} raw @returns {(name: string) => BaseInfo | null} */
const baseReader = ({ bases, classes }) => {
  const all = Object.values(bases);
  const inherited = inheritedTags(all);
  return (name) => {
    const infos = all
      .filter((b) => b.name === name)
      .map((b) => ({
        category: classes[b.item_class]?.category_id ?? '',
        tags: b.tags.slice(0, b.tags.length - (inherited.get(b.inherits_from) ?? []).length),
        ...{ w: b.inventory_width, h: b.inventory_height, ar: b.properties['armour']?.min ?? 0 },
        ...{ ev: b.properties['evasion']?.min ?? 0, es: b.properties['energy_shield']?.min ?? 0 },
      }))
      // A quest item can share its name with the tradable one.
      .filter((i) => i.category !== 'QuestItem' && i.category !== '');
    const [one] = infos;
    return one !== undefined && infos.every((i) => JSON.stringify(i) === JSON.stringify(one))
      ? one
      : null;
  };
};

/** The items the trade list names and EE2 has no row for: a unique by its name and base. @param {TradeList} list @param {Ee2} ee2 */
const missingItems = (list, ee2) => {
  const names = new Set(ee2.rows.filter((r) => r.namespace !== 'UNIQUE').map((r) => r.refName));
  const pairs = new Set(ee2.rows.map((r) => `${String(r.refName)}::${String(r.unique?.base)}`));
  const entries = list.result.flatMap((g) => g.entries.map((e) => ({ ...e, group: g.id })));
  const isUnique = (/** @type {TradeEntry} */ e) => e.flags?.unique === true;
  return {
    uniques: entries
      .filter((e) => isUnique(e) && !pairs.has(`${String(e.name)}::${e.type}`))
      .map((e) => /** @type {[string, string]} */ ([String(e.name), e.type]))
      .toSorted((a, b) => ordinal(a.join(), b.join())),
    bases: [
      ...new Map(
        entries
          .filter((e) => !isUnique(e) && !names.has(e.type))
          .map((e) => /** @type {const} */ ([e.type, e.group])),
      ),
    ].toSorted(([a], [b]) => ordinal(a, b)),
  };
};

/** @param {Raw} raw @param {Ee2} ee2 @returns {Recorded} */
export const recordOf = (raw, ee2) => {
  const { uniques, bases } = missingItems(raw.items, ee2);
  const baseOf = baseReader(raw);
  const answered = answeredIds(ee2);
  const stats = raw.stats.result
    .flatMap((g) => g.entries)
    .filter((e) => !answered.has(e.id))
    .map((e) => /** @type {[string, string]} */ ([e.id, e.text]))
    .toSorted(([a], [b]) => ordinal(a, b));
  const described = describedStats(raw.lua);
  const hashes = new Set(stats.flatMap(([id]) => /stat_(\d+)$/.exec(id)?.[1] ?? []));
  return {
    uniques,
    bases,
    baseItems: Object.fromEntries(
      bases.flatMap(([name]) => {
        const info = baseOf(name);
        return info === null ? [] : [[name, info]];
      }),
    ),
    stats,
    descriptions: Object.fromEntries(
      [...hashes].flatMap((hash) => {
        const description = described.get(Number(hash));
        return description === undefined ? [] : [[hash, description]];
      }),
    ),
  };
};

/** One recorded row on each line, so a re-record reads as a diff. @param {Record<string, unknown>} members */
export const recordText = (members) => {
  const blocks = Object.entries(members).map(([key, value]) => {
    const rows = Array.isArray(value)
      ? value.map((v) => JSON.stringify(v))
      : Object.entries(/** @type {object} */ (value)).map(
          ([k, v]) => `${JSON.stringify(k)}:${JSON.stringify(v)}`,
        );
    const open = Array.isArray(value) ? '[' : '{';
    const close = Array.isArray(value) ? ']' : '}';
    return `${JSON.stringify(key)}:${open}\n${rows.join(',\n')}\n${close}`;
  });
  return `{\n${blocks.join(',\n')}\n}\n`;
};
