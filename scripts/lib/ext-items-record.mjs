// The recording half of gen-ext-items.mjs: RePoE's base items, mods, essences and uniques and four tables of the game client -> the extension's game-items.json (each item's class and the lines the game prints for it, and the flavour of the uniques PoB has none for). Exports recordItems, recordText.

/** @typedef {{ name: string, item_class: string, release_state: string, implicits: string[], properties: Record<string, unknown> }} RepoeBase */
/** @typedef {{ Id: string, Name: string, FlavourTextKey: number | null }} BaseRow */
/** @typedef {{ Id: string, Text: string }} TextRow */
/** @typedef {{ Item: number, Description: string }} PackRow */
/**
 * @typedef {object} Raw
 * @property {Record<string, RepoeBase>} bases
 * @property {Record<string, { text?: string | null }>} mods
 * @property {Record<string, { mods: Record<string, string> }>} essences the mod each item class gets
 * @property {Record<string, { name: string, visual_identity: { id: string } }>} uniques
 * @property {BaseRow[]} baseRows
 * @property {TextRow[]} flavour
 * @property {TextRow[]} strings
 * @property {PackRow[]} packs
 */
/** @typedef {{ n: string, c: string, t: string[], a: string[] }} Item */
/** @typedef {{ classHelp: Record<string, string[]>, help: string[], uniqueFlavour: Record<string, string[]>, items: Item[] }} Recorded */

// Not items a stash can hold: placeholders, event stand-ins and the shop.
const LEFT_OUT_CLASSES = Object.freeze([
  'HiddenItem',
  'GhostItem',
  'ArchnemesisMod',
  'Microtransaction',
]);
const PLACEHOLDER = /\[(?:unused|dnt|do not use)|^playtest |^wip /iu;

// A name two classes carry keeps the first, except where the first is the class the game no longer drops.
const SUPERSEDED = Object.freeze([
  'DelveSocketableCurrency',
  'Incubator',
  'QuestItem',
  'MiscMapItem',
]);

// Every unique map's base is the plain "Map", which the client files as an area's item: its maps are map keys.
const PLAIN_MAP = 'Map';

/**
 * The client string (or strings) the game prints under every item of a class: BaseItemTypes does not link them. Where
 * the items of one class print different ones, all of them: they are lines to avoid, and avoiding more only costs
 * characters.
 * @type {Readonly<Record<string, RegExp>>}
 */
const CLASS_HELP = Object.freeze({
  'Active Skill Gem': /^ItemDescriptionActiveSkillGem$/u,
  'Support Skill Gem': /^ItemDescriptionSupportSkillGem$/u,
  Jewel: /^ItemDescription(?:Passive|Affliction|Blighted)Jewel/u,
  AbyssJewel: /^ItemDescriptionAbyssJewel$/u,
  LifeFlask: /^ItemDescriptionFlask$/u,
  ManaFlask: /^ItemDescriptionFlask$/u,
  HybridFlask: /^ItemDescriptionFlask$/u,
  UtilityFlask: /^ItemDescriptionFlaskUtility1$/u,
  Tincture: /^ItemDescriptionTincture$/u,
  AnimalCharm: /^ItemDescriptionAnimalCharm$/u,
  Map: /^ItemDescriptionMap$/u,
  MapKey: /^ItemDescriptionMap$/u,
  MapFragment: /^ItemDescription(?:MapFragment|PantheonVessel|LabyrinthMapItem|AbyssPinnacleKey)$/u,
  MiscMapItem: /^ItemFunction/u,
  VaultKey: /^ItemDescription.*VaultKey/u,
  Breachstone: /^ItemDescriptionBreachMapItem/u,
  ItemisedCorpse: /^ItemDescriptionItemisedCorpse$/u,
  NecropolisPack: /^ItemDescriptionNecropolisPack$/u,
  PantheonSoul: /^ItemDescriptionPantheonSoul$/u,
  AtlasRelic: /^ItemDescriptionAtlasRelic$/u,
  AtlasUpgradeItem: /WatchstoneDescriptionText$/u,
  Relic: /^ItemDescriptionSanctumRelic$/u,
  SanctumSpecialRelic: /^ItemDescriptionSanctumSpecialRelic$/u,
  ItemisedSanctum: /^ItemFunctionItemisedSanctum$/u,
  HeistContract: /^ItemDescriptionHeistContract$/u,
  HeistBlueprint: /^ItemDescriptionHeistBlueprint$/u,
  HeistObjective: /^HeistSellToFenceDescription$/u,
  HeistEquipmentTool: /^ItemDescriptionHeistItem$/u,
  HeistEquipmentWeapon: /^ItemDescriptionHeistItem$/u,
  HeistEquipmentUtility: /^ItemDescriptionHeistItem$/u,
  HeistEquipmentReward: /^ItemDescriptionHeistItem$/u,
  Trinket: /^ItemDescriptionTrinket$/u,
  UniqueFragment: /^ItemDescriptionUniqueFragment$/u,
  ExpeditionLogbook: /^ItemDescriptionExpeditionLogbook$/u,
  DeepwaterChart: /^ItemDescriptionDeepwaterChart$/u,
  CocoonedItem: /^ItemDescriptionCocoonedItem$/u,
  Leaguestone: /^LeagueStonePopupHelperText$/u,
  MemoryLine: /^MemoryLinesDescription$/u,
  MetamorphosisDNA: /^MetamorphosisItemisedMapBoss$/u,
});
/** Every string an item popup can print: the noise corpus holds them all. */
const HELP = /^Item(?:Description|Function|Popup)/u;

/** @param {string[]} lines */
const distinct = (lines) => [...new Set(lines)];
/** Code-unit order. @param {string} a @param {string} b */
const ordinal = (a, b) => Number(a > b) - Number(a < b);

/**
 * GGG's markup -> the lines the item shows: `<colour>{text}` its text, `[Key|shown]` what is shown.
 * @param {unknown} text
 * @returns {string[]}
 */
const linesOf = (text) =>
  typeof text !== 'string'
    ? []
    : distinct(
        text
          .replaceAll(/<[^<>]*>/gu, '')
          .replaceAll(/\[(?:[^[\]|]*\|)?([^[\]|]*)\]/gu, '$1')
          .replaceAll(/[{}]/gu, '')
          .split(/\r?\n/u)
          .map((line) => line.trim())
          .filter((line) => line !== ''),
      );

/** The lines of every string whose id matches. @param {TextRow[]} strings @param {RegExp} id */
const stringLines = (strings, id) =>
  distinct(
    strings
      .filter((s) => id.test(s.Id) && !s.Text.includes('[UNUSED]'))
      .flatMap((s) => linesOf(s.Text.replaceAll(/\{\d+\}/gu, '#'))), // `{0}`: what the game fills in
  );

/**
 * One item's own lines: its flavour and directions (printed word for word, a search term may come from them), and what
 * a term must only avoid (its description, its implicits, a corpse's ability, an ember's or an essence's effect).
 * @param {Raw} raw @param {RepoeBase} base @param {{ flavour: string, pack: string, essence: Record<string, string> }} joined
 */
const itemOf = (raw, base, joined) => {
  const p = base.properties;
  return {
    n: base.name,
    c: base.name === PLAIN_MAP ? 'MapKey' : base.item_class,
    t: distinct([...linesOf(joined.flavour), ...linesOf(p['directions'])]),
    a: distinct([
      ...linesOf(p['description']),
      ...linesOf(p['monster_ability_text']),
      ...linesOf(p['monster_category']),
      ...linesOf(joined.pack),
      ...base.implicits.flatMap((id) => linesOf(raw.mods[id]?.text)),
      // The game groups the classes ("Other Jewellery: ..."); one line a class avoids the same effect text.
      ...Object.entries(joined.essence).flatMap(([slot, id]) =>
        linesOf(raw.mods[id]?.text).map((line) => `${slot}: ${line}`),
      ),
    ]),
  };
};

/**
 * Two records of one name: a copy prints either, so only a line of both stays own text and the rest is avoided.
 * @param {Item | undefined} held @param {Item} item
 */
const merged = (held, item) => {
  if (held === undefined) {
    return item;
  }
  const t = held.t.filter((line) => item.t.includes(line));
  const either = [...held.t, ...item.t].filter((line) => !t.includes(line));
  return {
    n: held.n,
    c: SUPERSEDED.includes(held.c) ? item.c : held.c,
    t,
    a: distinct([...held.a, ...item.a, ...either]),
  };
};

/**
 * The flavour of each unique `known` does not hold: a unique's flavour carries the id of its picture.
 * @param {Raw} raw @param {readonly string[]} known
 */
const flavourOfUniques = (raw, known) => {
  const texts = new Map(raw.flavour.map((row) => [row.Id, row.Text]));
  return Object.fromEntries(
    Object.values(raw.uniques)
      .filter((u) => !known.includes(u.name))
      .map((u) => /** @type {const} */ ([u.name, linesOf(texts.get(u.visual_identity.id))]))
      .filter(([, lines]) => lines.length > 0)
      .toSorted(([a], [b]) => ordinal(a, b)),
  );
};

/** @param {Raw} raw @param {readonly string[]} pobFlavours the uniques PoB's FlavourText.lua holds @returns {Recorded} */
export const recordItems = (raw, pobFlavours) => {
  const flavourOf = new Map(
    raw.baseRows.flatMap((row) =>
      row.FlavourTextKey === null ? [] : [[row.Id, raw.flavour[row.FlavourTextKey]?.Text ?? '']],
    ),
  );
  const packOf = new Map(raw.packs.map((p) => [raw.baseRows[p.Item]?.Id ?? '', p.Description]));
  /** @type {Map<string, Item>} */ const items = new Map();
  for (const [id, base] of Object.entries(raw.bases)) {
    const name = base.name.trim();
    const kept =
      name !== '' &&
      !PLACEHOLDER.test(name) &&
      base.release_state !== 'unreleased' &&
      !LEFT_OUT_CLASSES.includes(base.item_class);
    if (kept) {
      const joined = {
        flavour: flavourOf.get(id) ?? '',
        pack: packOf.get(id) ?? '',
        essence: raw.essences[id]?.mods ?? {},
      };
      items.set(name, merged(items.get(name), itemOf(raw, { ...base, name }, joined)));
    }
  }
  return {
    classHelp: Object.fromEntries(
      Object.entries(CLASS_HELP).map(([c, id]) => [c, stringLines(raw.strings, id)]),
    ),
    help: stringLines(raw.strings, HELP),
    uniqueFlavour: flavourOfUniques(raw, pobFlavours),
    items: [...items.values()].toSorted((a, b) => ordinal(a.n, b.n)),
  };
};

/** One item a line, so a re-recording reads as a diff. @param {{ _meta: unknown } & Recorded} file */
export const recordText = ({ _meta, classHelp, help, uniqueFlavour, items }) =>
  [
    '{',
    `"_meta":${JSON.stringify(_meta)},`,
    `"classHelp":${JSON.stringify(classHelp)},`,
    `"help":${JSON.stringify(help)},`,
    `"uniqueFlavour":${JSON.stringify(uniqueFlavour)},`,
    `"items":[`,
    items.map((item) => JSON.stringify(item)).join(',\n'),
    ']}',
    '',
  ].join('\n');
