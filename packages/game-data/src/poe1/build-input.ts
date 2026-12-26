// The PoE1 rung 0 (S23 R8-R13): an item text to S4's PricingInput of `game: 'poe1'` or a refusal: the first refusals
// and the R10 route (`route.ts`), then APT's active preset, the old exact search filters and stats
// (`old: price-suggest/exact-suggest.ts:79-153`, written new) and S4's identified state: buildPoe1Input.
import { CurrencyIdSchema, type Result } from '@exile-workbench/contracts';
import type { PricingInput } from '@exile-workbench/pricing';
import { z } from 'zod';
import type { AptCore } from '../apt/core.ts';
import type { BuildRequest, Rung0Outcome } from '../build-input.ts';
import { ee2Parse } from '../ee2/parse.ts';
import { copyDoubts, withDoubts } from '../rung0/copy-doubts.ts';
import { ignoredLines, type ItemRefusal } from '../rung0/refusals.ts';
import { rung0Hash } from '../rung0/rung0-hash.ts';
import { pricingFilters, searchFiltersOf } from '../rung0/search-filters.ts';
import {
  ee2StatsOf,
  presetRowsOf,
  selectRung0Stats,
  type PresetRow,
} from '../rung0/stat-selection.ts';
import type { UniqueRecord } from '../rung0/unique-candidates.ts';
import { cutLines } from './cut-line.ts';
import type { Poe1ExchangeRecord } from './exchange.ts';
import { aptCopyText, poe1PresetInput } from './preset-input.ts';
import { routePoe1 } from './route.ts';

/** The APT core and the items-table reads the PoE1 rung 0 looks records up in. */
export type Poe1BuildDeps = {
  readonly core: Pick<AptCore, 'parseClipboard' | 'createPresets' | 'statsWith'>;
  readonly uniques: readonly UniqueRecord[];
  /** Each unique's items-table record by refName, the first in table order (it replaces a resolved copy's info). */
  readonly uniqueInfo: ReadonlyMap<string, unknown>;
};

type Outcome = Result<Rung0Outcome, ItemRefusal>;
type Filters = PricingInput['filters'];
type Stat = PricingInput['stats'][number];

const ITEM_CLASS = /^Item Class: (.+)$/m;
const RARITY = /^Rarity: (.+)$/m;
const MERCENARY_WARRANT = 'Mercenary Warrant';
/** `EXACT_PROPERTY_IDS`: the property rows an exact search keeps (a blueprint's wing counts, #384). */
const EXACT_PROPERTY_IDS: readonly string[] = [
  'item.heist_wings_revealed',
  'item.heist_wings_total',
] as const;
/** `EXACT_RARITY`: a non-unique is asked at its own rarity; a unique is searched by name. */
const EXACT_RARITY: Readonly<Record<string, string>> = {
  Normal: 'normal',
  Magic: 'magic',
  Rare: 'rare',
} as const;

const ItemSchema = z.looseObject({
  rarity: z.string().optional(),
  category: z.string().optional(),
  info: z.looseObject({ refName: z.string(), name: z.string().optional() }),
  stackSize: z.looseObject({ value: z.number() }).optional(),
  // The lines APT's parser read but mapped to no stat (`ParsedItem.unknownModifiers`): priced without them, named.
  unknownModifiers: z.array(z.looseObject({ text: z.string(), type: z.string() })),
  mercenaryBuild: z
    .looseObject({
      mercenaryBuild: z.unknown(),
    })
    .optional(),
});
type Item = z.infer<typeof ItemSchema>;

const NumericSchema = z.looseObject({ value: z.number(), disabled: z.boolean() });
const ExactFiltersSchema = z.looseObject({
  searchRelaxed: z
    .looseObject({
      disabled: z.boolean(),
      sub: z.looseObject({ disabled: z.boolean() }).optional(),
    })
    .optional(),
  unidentified: z.looseObject({ value: z.boolean(), disabled: z.boolean() }).optional(),
  itemLevel: NumericSchema.optional(),
  gemLevel: NumericSchema.optional(),
  quality: NumericSchema.optional(),
  rarity: z.looseObject({ value: z.string(), disabled: z.boolean() }).optional(),
  corrupted: z.looseObject({ value: z.boolean(), exact: z.boolean().optional() }).optional(),
});

const RowSchema = z.looseObject({
  group: z.string().optional(),
  meta: z.looseObject({ statRef: z.string() }).optional(),
  statRef: z.string().optional(),
  tag: z.string().optional(),
  tradeId: z.array(z.string()).optional(),
  disabled: z.boolean().optional(),
  /** A group's members (APT's `FilterGroup.stats`). */
  stats: z.array(z.unknown()).optional(),
});

const PrimariesSchema = z.looseObject({
  skills: z.array(z.looseObject({ type: z.string(), name: z.string() })),
});

const lineOf = (text: string, re: RegExp): string | null => re.exec(text)?.[1] ?? null;

/**
 * `exactSearchFilters`: a bare relaxed category off, an unidentified copy's state and item level on, a gem's level and
 * quality on, a non-unique at its own rarity, a corrupted copy among corrupted ones; on APT's filters, a copy.
 */
const aptExactFilters = (raw: unknown, rarity: string): unknown => {
  const parsed = ExactFiltersSchema.safeParse(raw);
  if (!parsed.success || typeof raw !== 'object' || raw === null) {
    return raw;
  }
  const f = parsed.data;
  const out: Record<string, unknown> = { ...raw };
  const relaxed = f.searchRelaxed;
  if (
    relaxed !== undefined &&
    !relaxed.disabled &&
    !(relaxed.sub !== undefined && !relaxed.sub.disabled)
  ) {
    out['searchRelaxed'] = { ...relaxed, disabled: true };
  }
  if (f.unidentified?.value === true && f.unidentified.disabled) {
    out['unidentified'] = { ...f.unidentified, disabled: false };
    if (f.itemLevel?.disabled === true) {
      out['itemLevel'] = { ...f.itemLevel, disabled: false };
    }
  }
  if (f.gemLevel?.disabled === true) {
    out['gemLevel'] = { ...f.gemLevel, disabled: false };
  }
  if (f.gemLevel !== undefined && f.quality?.disabled === true && f.quality.value > 0) {
    out['quality'] = { ...f.quality, disabled: false };
  }
  const own = EXACT_RARITY[rarity];
  if (own !== undefined && f.rarity !== undefined) {
    out['rarity'] = { value: own, disabled: false };
  }
  if (f.corrupted?.value === true && f.corrupted.exact !== true) {
    out['corrupted'] = { ...f.corrupted, exact: true };
  }
  return out;
};

/**
 * S4's filters of APT's: the ladder asks the identified state (`searchFiltersOf`); an exact search asks it only where
 * APT built an `unidentified` filter (an identified gem or base sends none, as the old exact body did).
 */
const narrowedFilters = (apt: unknown, mode: 'ladder' | 'exact'): Filters => {
  const filters = pricingFilters(apt);
  if (mode === 'ladder') {
    return searchFiltersOf(filters);
  }
  const built =
    typeof apt === 'object' && apt !== null && Reflect.get(apt, 'unidentified') !== undefined;
  return built ? filters : { ...filters, unidentified: { value: false, disabled: true } };
};

/** `exactSearchStats`: the enchants and wing counts the preset enabled; on a Mercenary Warrant its primary skills. */
const exactStats = (item: Item, presetStats: readonly unknown[]): Stat[] => {
  const rows = presetStats.map((row) => ({ row, read: RowSchema.safeParse(row) }));
  if (item.info.refName !== MERCENARY_WARRANT) {
    const kept = rows.flatMap(({ row, read }) =>
      read.success &&
      read.data.group === undefined &&
      read.data.disabled !== true &&
      (read.data.tag === 'enchant' || EXACT_PROPERTY_IDS.includes(read.data.tradeId?.[0] ?? ''))
        ? [row]
        : [],
    );
    const stats = ee2StatsOf(kept);
    return stats.ok ? selectRung0Stats(stats.value) : [];
  }
  const build = PrimariesSchema.safeParse(item.mercenaryBuild?.mercenaryBuild);
  const primaries = new Set(
    (build.success ? build.data.skills : []).filter((s) => s.type === 'primary').map((s) => s.name),
  );
  const skills = rows.flatMap(({ row, read }) => {
    if (!read.success) {
      return [];
    }
    const skill: unknown = read.data.group === undefined ? row : read.data.meta;
    const ref = read.data.group === undefined ? read.data.statRef : read.data.meta?.statRef;
    return ref !== undefined && primaries.has(ref) && typeof skill === 'object' && skill !== null
      ? [{ ...skill, disabled: false }]
      : [];
  });
  const stats = ee2StatsOf(skills);
  return stats.ok ? selectRung0Stats(stats.value) : [];
};

const inputOutcome = (input: PricingInput, warnings: readonly string[]): Outcome => ({
  ok: true,
  value: {
    kind: 'input',
    input,
    rung0Hash: rung0Hash(input),
    warnings: [...warnings],
  },
});

/** `req.itemText` is the copy as routed (`aptCopyText`). */
const baseInput = (req: BuildRequest, item: Item | null, stackSize: number | null) => ({
  game: 'poe1' as const,
  league: req.league,
  item: {
    rarity: item?.rarity ?? lineOf(req.itemText, RARITY) ?? '',
    category: item?.category ?? null,
    itemClass: lineOf(req.itemText, ITEM_CLASS),
    name: item?.info.name ?? null,
    baseType: item?.info.refName ?? null,
    stackSize,
  },
  trade: { collapse: req.trade.collapse, currency: req.trade.currency, listed: req.trade.listed },
  excludeListingIds: [],
});

/** Routes (1) and (2): priced from poe.ninja at 0 searches (R28); the filters name the record's type only. */
const exchangeInput = (req: BuildRequest, record: Poe1ExchangeRecord): Outcome => {
  const tag = record.tradeTag === null ? null : CurrencyIdSchema.safeParse(record.tradeTag);
  return inputOutcome(
    {
      ...baseInput(req, null, record.stackSize),
      item: {
        ...baseInput(req, null, record.stackSize).item,
        name: record.refName,
        baseType: record.refName,
      },
      mode: 'exchange',
      fallbackWithoutStats: false,
      filters: pricingFilters({ searchExact: { baseType: record.refName } }),
      stats: [],
      exchange: {
        refName: record.refName,
        tradeTag: tag?.success === true ? tag.data : null,
        stackSize: record.stackSize,
      },
    },
    [],
  );
};

const parsedItem = (
  deps: Poe1BuildDeps,
  text: string,
  refName: string | null,
): Result<{ raw: object; item: Item }, ItemRefusal> => {
  const answer = ee2Parse(deps.core, text);
  if (!answer.ok) {
    return { ok: false, error: { reason: 'line-not-read', error: answer.error } };
  }
  const raw =
    refName === null ? answer.value : { ...answer.value, info: deps.uniqueInfo.get(refName) };
  const item = ItemSchema.safeParse(raw);
  return item.success
    ? { ok: true, value: { raw, item: item.data } }
    : {
        ok: false,
        error: {
          reason: 'not-ported',
          error: `PoE1 item record unreadable: ${refName ?? 'parse'}`,
        },
      };
};

/** The outcome and, for a searched copy, its APT active preset's rows as built (null on every other route). */
type Poe1Trace = {
  readonly outcome: Outcome;
  readonly presetStats: readonly unknown[] | null;
  /** The lines APT did not read that may be cut short. */
  readonly cut?: readonly string[];
};

const untraced = (outcome: Outcome): Poe1Trace => ({ outcome, presetStats: null });

/** Routes (3) to (9): APT's active preset, then the ladder's or the exact search's filters and stats. */
const searchedInput = (
  deps: Poe1BuildDeps,
  req: BuildRequest,
  route: {
    readonly mode: 'ladder' | 'exact';
    readonly refName: string | null;
    readonly warnings: readonly string[];
    /** R10a: a Viscera's modifier is the item, so its exact search keeps the preset's searchable rows. */
    readonly presetStats?: true;
  },
): Poe1Trace => {
  const parsed = parsedItem(deps, req.itemText, route.refName);
  if (!parsed.ok) {
    return untraced(parsed);
  }
  const { raw, item } = parsed.value;
  const preset = poe1PresetInput(deps.core, { item: raw, trade: req.trade, league: req.league });
  if (!preset.ok) {
    return untraced({ ok: false, error: { reason: 'not-ported', error: preset.error } });
  }
  // R10a: the slot alone would search every Viscera of it (248 to 210,970 chaos), so no read modifier is no search.
  if (route.presetStats === true && !preset.value.stats.some((stat) => !stat.disabled)) {
    return untraced({
      ok: false,
      error: { reason: 'not-ported', error: 'Viscera modifier not read' },
    });
  }
  const exact = route.mode === 'exact';
  // A unique is searched by its name, and a whole one may well end on a line APT does not read.
  const unread = item.rarity === 'Unique' ? [] : item.unknownModifiers.map((line) => line.text);
  const aptFilters = exact
    ? aptExactFilters(preset.value.aptFilters, item.rarity ?? '')
    : preset.value.aptFilters;
  const outcome = inputOutcome(
    {
      ...baseInput(req, item, item.stackSize?.value ?? null),
      mode: route.mode,
      fallbackWithoutStats: false,
      filters: narrowedFilters(aptFilters, route.mode),
      stats:
        exact && route.presetStats !== true
          ? exactStats(item, preset.value.presetStats)
          : preset.value.stats,
      exchange: null,
      aptFilters,
    },
    [...route.warnings, ...ignoredLines(item.unknownModifiers)],
  );
  return { outcome, presetStats: preset.value.presetStats, cut: cutLines(deps.core, unread) };
};

/**
 * A row as itself; a group's members, but none of a `not` group (a stat the item must lack). APT puts a timeless jewel's
 * seed in a `one` group with its family (`apt: filters/pseudo/timeless-jewel.ts:13-41`).
 */
const groupMembers = (row: unknown): unknown[] => {
  const read = RowSchema.safeParse(row);
  if (!read.success || read.data.group === undefined) {
    return [row];
  }
  return read.data.group === 'not' ? [] : (read.data.stats ?? []);
};

const routedInput = (deps: Poe1BuildDeps, req: BuildRequest): Poe1Trace => {
  const routed = routePoe1(deps.core, req, deps.uniques);
  if (!routed.ok) {
    return untraced(routed);
  }
  const route = routed.value;
  switch (route.kind) {
    case 'exchange':
      return untraced(exchangeInput(req, route.record));
    case 'unique-candidates':
      return untraced({
        ok: true,
        value: {
          kind: 'unique-candidates',
          base: route.base,
          names: [...route.names],
          rung0Hash: null,
        },
      });
    case 'ladder':
      return searchedInput(deps, req, { mode: 'ladder', refName: null, warnings: [] });
    case 'exact':
      return searchedInput(deps, req, {
        mode: 'exact',
        refName: route.path === 'unidentified-unique' ? route.refName : null,
        warnings: route.warnings,
        ...(route.path === 'viscera' ? { presetStats: true } : {}),
      });
  }
};

/**
 * S23 R8's route (as PoE2's `traceInput`): the outcome, its copy's doubts named whatever the route (R37), and on a searched
 * route the preset rows it was built from.
 */
const tracePoe1Input = (deps: Poe1BuildDeps, asked: BuildRequest): Poe1Trace => {
  const req = { ...asked, itemText: aptCopyText(asked.itemText) };
  const traced = routedInput(deps, req);
  const { outcome, cut } = traced;
  return outcome.ok
    ? {
        ...traced,
        outcome: {
          ok: true,
          value: withDoubts(outcome.value, copyDoubts(req.itemText, 'poe1', cut), req.allowPartial),
        },
      }
    : traced;
};

/** S23 R8: the PoE1 rung-0 input and its hash, the unique candidates, or the refusal. */
export const buildPoe1Input = (deps: Poe1BuildDeps, asked: BuildRequest): Outcome =>
  tracePoe1Input(deps, asked).outcome;

/**
 * The copy's APT active preset rows with a trade id (`presetRowsOf`), a group's members included, for the
 * agent item filters door, off the same trace as the price input. A refused copy and rows that do not read are the
 * error, never an empty list (TS-ERR-8); a route with no preset (exchange, unique candidates) has none.
 */
export const poe1PresetRows = (
  deps: Poe1BuildDeps,
  asked: BuildRequest,
): Result<PresetRow[], string> => {
  const { outcome, presetStats } = tracePoe1Input(deps, asked);
  if (!outcome.ok) {
    return { ok: false, error: outcome.error.error };
  }
  const rows = ee2StatsOf((presetStats ?? []).flatMap(groupMembers));
  return rows.ok ? { ok: true, value: presetRowsOf(rows.value) } : rows;
};
