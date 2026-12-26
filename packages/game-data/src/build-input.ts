// S6 R15-R19: an item text to S4's PricingInput or a refusal, in the old door's order (parse, exchange, kind,
// unique candidates, pick, unmapped lines, mode): traceInput, buildInput.
import type { LeagueId, Result } from '@exile-workbench/contracts';
import type { PassLine, PricingInput } from '@exile-workbench/pricing';
import type { Ee2Core } from './ee2/core.ts';
import { ee2Parse, ee2ParsedOrNull } from './ee2/parse.ts';
import { copyDoubts, withDoubts } from './rung0/copy-doubts.ts';
import { exchangeRecordOf, type ExchangeRecord } from './rung0/exchange.ts';
import { chooseMode, type ModeChoice } from './rung0/mode.ts';
import { isSocketable, ownFilters, type OwnFilters } from './rung0/own-filters.ts';
import {
  GEARED_RARITIES,
  ITEM_CLASS,
  ItemSchema,
  lineAfter,
  MAP,
  RARITY,
  type Item,
} from './rung0/parsed-item.ts';
import { passRecordOf, type PassRecord } from './rung0/pass-line.ts';
import { presetInput, type PresetInput, type TradeOptions } from './rung0/preset-input.ts';
import {
  exactWarnings,
  ignoredLines,
  lineNotRead,
  lineNotReadAt,
  partialLines,
  refuseText,
  unmappedLines,
  type ItemRefusal,
  type PartialLines,
} from './rung0/refusals.ts';
import { refused, refusedKind } from './rung0/refused-kind.ts';
import { rung0Hash } from './rung0/rung0-hash.ts';
import { firstUnreadLine } from './rung0/unread-lines.ts';
import { searchOfMode, shownWithoutTradeId } from './rung0/mode-search.ts';
import { exchangeFilters, pricingFilters, waystoneRows } from './rung0/search-filters.ts';
import { ee2StatsOf, selectRung0Stats } from './rung0/stat-selection.ts';
import type { TradeTagRecord } from './rung0/trade-tags.ts';
import { uniqueCandidates, uniqueKey, type UniqueRecord } from './rung0/unique-candidates.ts';

export type BuildRequest = {
  readonly itemText: string;
  readonly unidUnique: string | null;
  readonly league: LeagueId;
  readonly trade: TradeOptions;
  /** Only the user's price check opts in to a partial outcome; absent = refused as before. */
  readonly allowPartial?: true;
  /** S19 D18: what the league's newest poe.ninja pass holds for this name; absent = no pass is read. */
  readonly passLine?: (name: string) => PassLine;
};

/** An input a price door runs, its cache key and the warnings of its copy. */
type Ask = {
  readonly input: PricingInput;
  readonly rung0Hash: string;
  readonly warnings: string[];
};

export type Rung0Outcome =
  | (Ask & {
      readonly kind: 'input';
      /** Present when the price ignores unmapped lines of a rare or magic copy. */
      readonly partial?: PartialLines;
      /** S19 D18 (14.12.2026): the copy's ask of the pass, run only when its search finds no market. */
      readonly ifNoMarket?: Ask;
    })
  | {
      readonly kind: 'unique-candidates';
      readonly base: string;
      readonly names: string[];
      readonly rung0Hash: null;
    };

/** The EE2 core and the items-table reads buildInput looks records up in. */
export type BuildDeps = {
  readonly core: Ee2Core;
  readonly tradeTags: readonly TradeTagRecord[];
  readonly uniques: readonly UniqueRecord[];
  /** Each unique's items-table record as EE2 reads it (`info`), by uniqueKey, the first in table order. */
  readonly uniqueInfo: ReadonlyMap<string, unknown>;
};

// EE2's GEM set (parser/meta.ts:149-154): the categories createFilters searches as a gem.
const GEMS: readonly string[] = ['Gem', 'Support Gem', 'Meta Gem'] as const;

const itemOf = (
  item: Item,
  text: string,
  exchange: ExchangeRecord | null,
): PricingInput['item'] => ({
  rarity: item.rarity ?? lineAfter(text, RARITY) ?? '',
  category: item.category ?? null,
  itemClass: lineAfter(text, ITEM_CLASS),
  name: item.info.name,
  baseType: item.info.unique?.base ?? item.info.refName,
  stackSize: exchange?.stackSize ?? item.stackSize?.value ?? null,
});

type Outcome = Result<Rung0Outcome, ItemRefusal>;
/** EE2's parsed item as it came (handed to createPresets) and the members this module reads of it. */
type Parsed = { readonly raw: object; readonly item: Item };

// A partial input hashes with its left-out lines: it never shares a cache row or a flight with a full copy.
const inputOutcome = (
  input: PricingInput,
  warnings: readonly string[],
  partial: PartialLines | null = null,
): Outcome => ({
  ok: true,
  value: {
    kind: 'input',
    input,
    rung0Hash: rung0Hash(input, partial?.warnings),
    warnings: [...warnings],
    ...(partial === null ? {} : { partial }),
  },
});

const TABLET_USES = 'pseudo.pseudo_number_of_uses_remaining';

// Review W2: one known stat is too thin a search to stand for the item.
const PARTIAL_MIN_KEPT = 2;
/** A partial copy prices only on the ladder with PARTIAL_MIN_KEPT known stats kept to search on. */
const searchesKnownLine = (kept: number, choice: Result<ModeChoice, ItemRefusal>): boolean =>
  kept >= PARTIAL_MIN_KEPT && choice.ok && choice.value.path === 'ladder';

const presetOf = (deps: BuildDeps, raw: object, req: BuildRequest): PresetInput => {
  const made = presetInput(deps.core.createPresets, {
    item: raw,
    trade: req.trade,
    league: req.league,
  });
  if (!made.ok) {
    throw new Error(made.error);
  }
  return made.value;
};

const baseInput = (req: BuildRequest, item: Item, exchange: ExchangeRecord | null) => ({
  game: 'poe2' as const,
  league: req.league,
  item: itemOf(item, req.itemText, exchange),
  trade: { collapse: req.trade.collapse, currency: req.trade.currency, listed: req.trade.listed },
  excludeListingIds: [],
});

type Resolved = { readonly parsed: Parsed; readonly warnings: readonly string[] };

/** The unique the copy is taken as (its record replaces EE2's base info, as EE2's UnidentifiedResolver does), the candidates, or the refusal. */
const resolveUnique = (
  deps: BuildDeps,
  parsed: Parsed,
  unidUnique: string | null,
): Result<Resolved | Rung0Outcome, ItemRefusal> => {
  const { item } = parsed;
  if (!(item.rarity === 'Unique' && item.isUnidentified && item.info.unique === undefined)) {
    return { ok: true, value: { parsed, warnings: [] } };
  }
  const base = item.info.refName;
  const found = uniqueCandidates({ base, category: item.category ?? '', unidUnique }, deps.uniques);
  if (!found.ok) {
    return found;
  }
  if (found.value.kind === 'unique-candidates') {
    const { names } = found.value;
    return {
      ok: true,
      value: { kind: 'unique-candidates', base, names: [...names], rung0Hash: null },
    };
  }
  const raw = {
    ...parsed.raw,
    info: deps.uniqueInfo.get(uniqueKey({ refName: found.value.refName, base })),
  };
  return {
    ok: true,
    value: { parsed: { raw, item: ItemSchema.parse(raw) }, warnings: found.value.warnings },
  };
};

const exchangeInput = (req: BuildRequest, item: Item, exchange: ExchangeRecord): Outcome =>
  inputOutcome(
    {
      ...baseInput(req, item, exchange),
      mode: 'exchange',
      fallbackWithoutStats: false,
      filters: exchangeFilters(exchange),
      stats: [],
      exchange: {
        refName: exchange.refName,
        tradeTag: exchange.tradeTag,
        stackSize: exchange.stackSize,
      },
    },
    ignoredLines(exchange.ignored ?? []),
  );

/** S19 D18: the record of a copy with no exchange tag by its pass; `item` null = EE2 did not read the copy. */
const passRecord = (req: BuildRequest, item: Item | null): PassRecord | null =>
  passRecordOf(req.itemText, item, req.passLine ?? (() => 'none'));

/** A copy EE2 has no record of, left to its pass (S19 D18), or the refusal it had. */
const unreadRoute = (req: BuildRequest, refusal: Outcome): Routed => {
  const pass = passRecord(req, null);
  if (pass === null) {
    return unrouted(refusal);
  }
  const { refName } = pass.record;
  const item = ItemSchema.parse({
    isUnidentified: false,
    unknownModifiers: [],
    info: { refName, name: refName },
  });
  return { outcome: exchangeInput(req, item, pass.record), path: 'exchange' };
};

type ExactPath = OwnFilters['path'] | 'gem';
type ExactSearch = Pick<OwnFilters, 'ignored'> & { readonly path: ExactPath };
/** The search path the outcome took (S19 Task 7): a mode's path, exchange or wombgift; null on a refusal or candidates. */
type TracePath = ModeChoice['path'] | 'exchange' | ExactPath | null;
type Routed = { readonly outcome: Outcome; readonly path: TracePath };

const unrouted = (outcome: Outcome): Routed => ({ outcome, path: null });

/** An exact search by `filters` alone: no stat row, no exchange record (a Wombgift, a trial coin, a soul core, a gem), nor an identified state, which none of them has; `ignored` are the lines its warning names. */
const exactInput = (
  req: BuildRequest,
  item: Item,
  search: Pick<PricingInput, 'filters'> & ExactSearch,
): Routed => {
  const input = {
    ...baseInput(req, item, null),
    mode: 'exact' as const,
    fallbackWithoutStats: false,
    filters: { ...search.filters, neverUnidentified: true as const },
    stats: [],
    exchange: null,
  };
  return { outcome: inputOutcome(input, exactWarnings(item, search.ignored)), path: search.path };
};

/** S19 R4: an identified unique tablet is searched from its uses up, so a spent one stands among fuller ones. */
const usesWarnings = (item: Item, stats: PricingInput['stats']): string[] => {
  const uses = stats.find((s) => s.tradeIds.includes(TABLET_USES))?.roll?.min;
  return item.rarity !== 'Unique' || typeof uses !== 'number'
    ? []
    : [`compared with tablets of ${String(uses)} or more uses left`];
};

const priced = (deps: BuildDeps, req: BuildRequest, resolved: Resolved): Routed => {
  const { item, raw } = resolved.parsed;
  const isUnique = item.info.unique !== undefined;
  const pick = req.unidUnique;
  if (pick !== null && !(item.isUnidentified && isUnique && item.info.refName === pick)) {
    const error = `unidUnique "${pick}" names no unique this copy can be`;
    return unrouted({ ok: false, error: { reason: 'bad-request', error } });
  }
  const unmapped = unmappedLines({
    unknownModifiers: item.unknownModifiers,
    waystone: item.category === MAP,
    resolvedUnique: item.rarity === 'Unique' && isUnique,
  });
  // A refused copy goes on as partial; it refuses after all unless the ladder searches a known line.
  const partial =
    unmapped.ok || req.allowPartial !== true
      ? null
      : partialLines(item.unknownModifiers, unmapped.error);
  // A caller that did not opt in refuses here, before any preset, exactly as before.
  if (!unmapped.ok && partial === null) {
    return unrouted(unmapped);
  }
  const preset = presetOf(deps, raw, req);
  const rows = ee2StatsOf(preset.presetStats);
  const waystone = item.category === MAP ? waystoneRows(preset) : [];
  const kept = rows.ok ? selectRung0Stats(rows.value).length : 0;
  const choice = chooseMode({
    rarity: item.rarity,
    category: item.category,
    isUnidentified: item.isUnidentified,
    refName: item.info.refName,
    isUnique,
    ladderKeptNone: kept === 0,
    noTradeId: shownWithoutTradeId(preset),
    waystoneRows: waystone.length,
  });
  if (!unmapped.ok && !searchesKnownLine(kept, choice)) {
    return unrouted(unmapped);
  }
  if (!choice.ok) {
    return unrouted(choice);
  }
  const filters = pricingFilters(preset.filters);
  const lines = unmapped.ok ? unmapped.value : (partial?.warnings ?? []);
  const search = searchOfMode(choice.value, item.rarity ?? '', { filters, preset, waystone });
  const outcome = inputOutcome(
    {
      ...baseInput(req, item, null),
      mode: choice.value.mode,
      fallbackWithoutStats: choice.value.fallbackWithoutStats,
      filters: search.filters,
      stats: search.stats,
      exchange: null,
    },
    [...resolved.warnings, ...lines, ...usesWarnings(item, search.stats)],
    partial,
  );
  return { outcome, path: choice.value.path };
};

/** The search of a copy the exchange does not price: game-data's own searches (a Wombgift, a trial coin, a soul core: S19 R7), a gem, kind, unique candidates, then the priced input. */
const searchRoute = (deps: BuildDeps, req: BuildRequest, parsed: Parsed): Routed => {
  const { category, unknownModifiers } = parsed.item;
  const own = ownFilters(parsed.item, req.itemText);
  if (own !== null) {
    return own.filters.ok
      ? exactInput(req, parsed.item, { ...own, filters: own.filters.value })
      : unrouted(own.filters);
  }
  // (S19 AC14 amend): a gem with no exchange record (lineage supports since EE2 aa52f640
  // dropped every GEM tradeTag) is searched as EE2 searches it (create-item-filters.ts:59-60, 494-572): its preset's
  // type, corrupted state, level, quality and sockets; no rarity, no category, no stat row.
  if (category !== undefined && GEMS.includes(category)) {
    const preset = presetOf(deps, parsed.raw, req);
    const filters = pricingFilters(preset.filters);
    return exactInput(req, parsed.item, { filters, path: 'gem', ignored: unknownModifiers });
  }
  const kind = refusedKind(req.itemText, parsed.item);
  if (kind !== null) {
    return unrouted({ ok: false, error: refused(kind) });
  }
  const resolved = resolveUnique(deps, parsed, req.unidUnique);
  if (!resolved.ok) {
    return unrouted(resolved);
  }
  return 'kind' in resolved.value
    ? unrouted({ ok: true, value: resolved.value })
    : priced(deps, req, resolved.value);
};

/** The copy's search with its ask of the pass for a `no-market`; a copy with no search asks the pass alone. */
const searchedFirst = (searched: Routed, byPass: Outcome): Routed => {
  const { outcome } = searched;
  if (!outcome.ok) {
    return { outcome: byPass, path: 'exchange' };
  }
  if (outcome.value.kind !== 'input' || !byPass.ok || byPass.value.kind !== 'input') {
    return searched;
  }
  const { input, rung0Hash, warnings } = byPass.value;
  const ifNoMarket = { input, rung0Hash, warnings };
  return { ...searched, outcome: { ok: true, value: { ...outcome.value, ifNoMarket } } };
};

/**
 * Whether the copy's own search comes before what its pass says (S19 D18, 14.12.2026): an incomplete pass may stay so for
 * hours, and a thin line is worth less than the listings a socketable has (a lineage gem has none).
 */
const searchesFirst = (pass: PassRecord | null, item: Item): boolean =>
  pass?.line === 'incomplete' || (pass?.line === 'thin' && isSocketable(item.info.craftable));

/** R15's route after the parse: the exchange (a tag, or what the pass says of the name), else the copy's own search. */
const route = (deps: BuildDeps, req: BuildRequest, parsed: Parsed): Routed => {
  // D18 (13.12.2026): what the currency exchange trades is priced by the pass before any search, tagged or not (S8 R20).
  const tagged = exchangeRecordOf(req.itemText, deps.tradeTags);
  const pass = tagged === null ? passRecord(req, parsed.item) : null;
  const record = tagged ?? pass?.record;
  if (record === undefined) {
    return searchRoute(deps, req, parsed);
  }
  const byExchange = exchangeInput(req, parsed.item, record);
  // A pass under way is waited for: the exchange step says it is downloading, as for a tagged item.
  return searchesFirst(pass, parsed.item)
    ? searchedFirst(searchRoute(deps, req, parsed), byExchange)
    : { outcome: byExchange, path: 'exchange' };
};

/** EE2's parse of the text: the parsed item, or line-not-read for a parse error or a modifier section EE2 did not read. */
const parse = (core: Ee2Core, itemText: string): Result<Parsed, ItemRefusal> => {
  const answer = ee2Parse(core, itemText);
  if (!answer.ok) {
    return { ok: false, error: lineNotRead(itemText, answer.error) };
  }
  const raw = answer.value;
  const item = ItemSchema.parse(raw);
  // EE2's parseModifiers skips every other rarity (currency, gem, card, quest): no modifier section is read there.
  if (item.rarity !== undefined && GEARED_RARITIES.includes(item.rarity)) {
    const unread = firstUnreadLine((text) => ee2ParsedOrNull(core, text), itemText, raw);
    if (unread !== null) {
      return { ok: false, error: lineNotReadAt(unread) };
    }
  }
  return { ok: true, value: withRecordTier({ raw, item }) };
};

/** EE2 takes a waystone's tier only from an identified copy's property section (`Parser.ts:395-397`): an unidentified one takes its record's tier (S19 R6). */
const withRecordTier = (parsed: Parsed): Parsed => {
  const { raw, item } = parsed;
  const tier = item.info.map?.tier;
  if (
    item.category !== MAP ||
    !item.isUnidentified ||
    item.mapTier !== undefined ||
    tier === undefined
  ) {
    return parsed;
  }
  return { raw: { ...raw, mapTier: tier }, item: { ...item, mapTier: tier } };
};

/** What buildInput saw: EE2's parsed item (before a unique pick replaces its info), a reader of its active preset, the outcome and its search path. */
export type InputTrace = {
  readonly parsed: object | null;
  readonly preset: () => PresetInput | null;
  readonly outcome: Outcome;
  readonly path: TracePath;
};

/** S23 R37: the other game's copy or one that ends early is named first whatever it was routed to, and its price is partial. */
const doubted = (req: BuildRequest, outcome: Outcome): Outcome =>
  outcome.ok
    ? {
        ok: true,
        value: withDoubts(outcome.value, copyDoubts(req.itemText, 'poe2'), req.allowPartial),
      }
    : outcome;

/** buildInput with what it saw on the way; the preset is built only when read (the corpus test reads it). */
export const traceInput = (deps: BuildDeps, req: BuildRequest): InputTrace => {
  const early = refuseText(req.itemText);
  if (early !== null) {
    return { parsed: null, preset: () => null, outcome: { ok: false, error: early }, path: null };
  }
  const parsed = parse(deps.core, req.itemText);
  if (!parsed.ok) {
    return { parsed: null, preset: () => null, ...unreadRoute(req, parsed) };
  }
  const { raw } = parsed.value;
  const routed = route(deps, req, parsed.value);
  return {
    parsed: raw,
    preset: () => presetOf(deps, raw, req),
    outcome: doubted(req, routed.outcome),
    path: routed.path,
  };
};

/** S6 X36's buildInput: the rung-0 PricingInput and its hash, the unique candidates, or the refusal. */
export const buildInput = (deps: BuildDeps, req: BuildRequest): Outcome =>
  traceInput(deps, req).outcome;
