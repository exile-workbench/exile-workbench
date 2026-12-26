// S34 R24 (task S34-D): POST /v1/agent/item/filters. The request's mods are rendered as ONE advanced item copy and read
// by the price pipeline's own rung-0 search builder, so the filters are exactly the ones a price check of that item
// would search with (a stat summed over several mods included). Each named mod header carries `m<i>`, so a stat's
// source names give back the mods it came from. No request, no grant (R5).
import { z } from 'zod';
import { AGENT_PSEUDO_TAG } from '@exile-workbench/contracts';
import type {
  AgentItemFilter,
  AgentItemFiltersAnswer,
  AgentItemFiltersRequest,
  AgentItemStat,
  Game,
  Result,
} from '@exile-workbench/contracts';
import {
  copyOf,
  headerOf,
  modsOf,
  nameOf,
  styleOf,
  type CopyStyle,
  type Mod,
} from '../item-copy.ts';
import type { AgentDoorOutcome } from '../refusal.ts';
import { AGENT_PREFIX } from '../strict-body.ts';

const PATH = '/v1/agent/item/filters';

/** One stat the pipeline sends (a rung-0 `StatFilter`'s members the door reads). */
type AgentItemRow = {
  readonly tag: string;
  /** EE2's stat text, `#` for each number. */
  readonly text: string;
  readonly tradeIds: readonly string[];
  /** Each source modifier's name, null for a nameless one (implicit, enchant, rune, unique). */
  readonly sourceNames?: readonly (string | null)[] | undefined;
};

/**
 * A row of the copy's active preset with a trade id (`GameData.presetRows`), the ones the price search leaves
 * out included: a unique's constant roll, an anointment, a fractured or desecrated twin, a cluster jewel's sockets.
 */
type AgentPresetRow = AgentItemRow & {
  readonly option: number | null;
  readonly roll: {
    readonly min: number | null;
    readonly max: number | null;
    readonly tradeInvert: boolean;
  } | null;
  /** EE2's or APT's reason for hiding the row (`filters.hide_const_roll`), null when shown. */
  readonly hidden: string | null;
  /** The roll's value: a constant roll keeps only it (`apt: create-stat-filters.ts:376-381`); null when none. */
  readonly value: number | null;
};

type SearchValue = {
  readonly stats: readonly Readonly<Record<string, unknown>>[];
  readonly rows: readonly AgentItemRow[];
  /** The copy's preset rows; a builder that reads none leaves it out. */
  readonly preset?: readonly AgentPresetRow[];
};

/**
 * The game's price pipeline over one item copy: `GameData.buildInput`, then `buildQuery` over its rung-0 stats. `stats`
 * is the body's `query.stats`, `rows` the sent stats; the error is the pipeline's refusal (`ItemRefusal`).
 */
export type AgentItemSearch = (
  itemText: string,
) => Result<SearchValue, { readonly reason: string; readonly error: string }>;

/** The door's collaborators. A missing builder = that game's data did not load. */
export type AgentItemFiltersDeps = {
  readonly poe1?: AgentItemSearch;
  readonly poe2?: AgentItemSearch;
};

/**
 * The pipeline's refusals that name lines it holds no stat for: those lines are unmapped (R24), never the item refused.
 * `unmapped-lines` names each line (`<type> line: <text>`), `no-trade-id` each stat text (`#` for a number). The
 * refusal's own code is the lines' unmapped reason.
 */
type LineRule = {
  readonly prefix: string;
  readonly marker: string | null;
  readonly reason: Reason;
};
const lineRuleOf = (reason: string): LineRule | null => {
  if (reason === 'unmapped-lines') {
    return { prefix: 'unmapped lines: ', marker: ' line: ', reason };
  }
  return reason === 'no-trade-id' ? { prefix: 'no trade2 id for: ', marker: null, reason } : null;
};

/** Each retry drops at least one line; a bound on the reads of one ask. */
const MAX_READS = 4;

/** A veiled mod's line, its stat unknown: `VEILED_PREFIX`, `VEILED_SUFFIX` of `renderer/public/data/en/client_strings.js` (ee2 :43-44, apt :55-56). */
const VEILED_LINES: Readonly<Record<Game, readonly string[]>> = {
  poe1: ['Veiled Prefix', 'Veiled Suffix'],
  poe2: ['Desecrated Prefix', 'Desecrated Suffix'],
} as const;
/** A mod no stat holds is `unrevealed` when veiled, else `otherwise`. */
const unheldReason = (mod: Mod, game: Game, otherwise: Reason): Reason =>
  VEILED_LINES[game].includes(mod.lines[0] ?? '') ? 'unrevealed' : otherwise;

/**
 * A PoE2 mod not yet revealed: EE2 reads it as veiled (`ee2: advanced-mod-desc.ts:205-206`), a type with no
 * stat, and refuses the whole item (`ee2: CheckedItem.vue:187`). The door leaves it unmapped and reads the rest.
 */
const isVeiled = (mod: Mod, game: Game): boolean =>
  game === 'poe2' && VEILED_LINES.poe2.includes(mod.lines[0] ?? '');

const FilterSchema = z.looseObject({
  id: z.string().min(1),
  value: z.looseObject({ min: z.number().optional(), max: z.number().optional() }).optional(),
});
const GroupSchema = z.looseObject({ type: z.string(), filters: z.array(FilterSchema) });

/** The body's `and` and `count` filters by id (an option rides inside the id); a `not` group maps nothing. */
const bodyFilters = (stats: readonly Readonly<Record<string, unknown>>[]): AgentItemFilter[] =>
  stats.flatMap((raw) => {
    const group = GroupSchema.safeParse(raw);
    if (!group.success || group.data.type === 'not') {
      return [];
    }
    return group.data.filters.map(({ id, value }) => ({
      id,
      value: {
        ...(value?.min === undefined ? {} : { min: value.min }),
        ...(value?.max === undefined ? {} : { max: value.max }),
      },
    }));
  });

const baseId = (id: string): string => id.split('|')[0] ?? id;

/** What `#` reads: a number (sign, digits, decimal point). */
const NUMBER = '[+-]?\\d+(?:\\.\\d+)?';
/** What `#` reads where an option may stand in its place (`Allocates #`): a number or the option's name. */
const NUMBER_OR_OPTION = `(?:${NUMBER}|.+)`;

/**
 * EE2's stat text as a pattern over the whole line: `#` reads `value`, the rest literal. An unsent row with no option
 * reads a number only, so `#% to Cold Resistance` never claims `Minions have +20% to Cold Resistance`.
 */
const matchesText = (text: string, line: string, value = NUMBER_OR_OPTION): boolean => {
  const pattern = text
    .split('#')
    .map((part) => part.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&'))
    .join(value);
  return new RegExp(`^${pattern}$`, 'u').test(line);
};

/** A mod the copy writes with no name (no header, or an unnamed one): only its text can find it. */
const isNameless = (mod: Mod, style: CopyStyle): boolean => {
  const header = headerOf(mod, style);
  return header === null || !header.includes(`"${nameOf(mod)}"`);
};

/**
 * The mods a stat came from: by name, else the nameless mods with a line its text reads, of the stat's own kind when
 * its tag is one (an enchant stat never takes an explicit line of the same text).
 */
const sourcesOf = (
  row: AgentItemRow,
  {
    mods,
    style,
    value,
  }: { readonly mods: readonly Mod[]; readonly style: CopyStyle; readonly value?: string },
): Mod[] => {
  const names = new Set((row.sourceNames ?? []).filter((n): n is string => n !== null));
  const named = mods.filter((m) => names.has(nameOf(m)));
  if (named.length > 0) {
    return named;
  }
  const nameless = mods.filter((m) => isNameless(m, style));
  const ofTag = nameless.some((m) => m.kind === row.tag)
    ? nameless.filter((m) => m.kind === row.tag)
    : nameless;
  // A stat text may span lines (a timeless jewel's seed): it reads as many consecutive lines of a mod.
  const span = row.text.split('\n').length;
  return ofTag.filter((m) =>
    m.lines.some((_, i) => matchesText(row.text, m.lines.slice(i, i + span).join('\n'), value)),
  );
};

type Read = {
  readonly stats: AgentItemStat[];
  readonly attributed: ReadonlySet<number>;
};

/** The `hidden` of an unsent stat EE2 or APT showed (a fractured row's twin, a timeless seed): no price check searches it. */
const UNSEARCHED = 'unsearched';

/**
 * An unsent row's filters: each id with its option inside (`id|option`), bounded by the row's roll as EE2 or APT built
 * it; no bound where the trade inverts the roll (the body's sign is the request builder's).
 */
const presetFilters = (row: AgentPresetRow): AgentItemFilter[] => {
  const { roll } = row;
  const value =
    roll === null || roll.tradeInvert
      ? {}
      : {
          ...(roll.min === null ? {} : { min: roll.min }),
          ...(roll.max === null ? {} : { max: roll.max }),
        };
  return row.tradeIds.map((id) => ({
    id: row.option === null || id.includes('|') ? id : `${id}|${String(row.option)}`,
    value,
  }));
};

/**
 * Each preset row the search did not send (no id of it in the body), as a stat on the mods its name or text
 * finds; a row no mod reads (a property) maps nothing. Its mods count as attributed. A line left off it goes to its
 * own stat if a row maps it, else to `unmapped`.
 */
const unsentStats = (
  preset: readonly AgentPresetRow[],
  sentIds: ReadonlySet<string>,
  read: {
    readonly mods: readonly Mod[];
    readonly style: CopyStyle;
    readonly attributed: Set<number>;
  },
): AgentItemStat[] =>
  preset.flatMap((row): AgentItemStat[] => {
    // A pseudo total is the pipeline's sum over several lines, never one line's own stat.
    if (row.tag === AGENT_PSEUDO_TAG || row.tradeIds.some((id) => sentIds.has(baseId(id)))) {
      return [];
    }
    // A row whose tag is a kind of its sources keeps only those: one stat never holds lines of two kinds.
    const found = sourcesOf(row, {
      ...read,
      value: row.option === null ? NUMBER : NUMBER_OR_OPTION,
    });
    const ofTag = found.filter((m) => m.kind === row.tag);
    const sources = ofTag.length > 0 ? ofTag : found;
    const [first] = sources;
    if (first === undefined) {
      return [];
    }
    sources.forEach((m) => read.attributed.add(m.index));
    const roll = row.roll?.min ?? row.roll?.max ?? row.value;
    return [
      {
        lines: sources.flatMap((m) => m.lines),
        filters: presetFilters(row),
        ...(roll === null ? {} : { roll }),
        kind: first.kind,
        tag: row.tag,
        hidden: row.hidden ?? UNSEARCHED,
      },
    ];
  });

const statsOf = (value: SearchValue, mods: readonly Mod[], style: CopyStyle): Read => {
  const filters = bodyFilters(value.stats);
  const attributed = new Set<number>();
  const stats = value.rows.flatMap((row): AgentItemStat[] => {
    // A row's id may carry its option (`enchant.stat_3948993189|12`), as the body's does.
    const own = filters.filter((f) => row.tradeIds.some((id) => baseId(id) === baseId(f.id)));
    const [first] = own;
    if (first === undefined) {
      return [];
    }
    const sources = sourcesOf(row, { mods, style });
    sources.forEach((m) => attributed.add(m.index));
    const roll = first.value.min ?? first.value.max;
    return [
      {
        lines: sources.length === 0 ? [row.text] : sources.flatMap((m) => m.lines),
        filters: own,
        ...(roll === undefined ? {} : { roll }),
        kind: sources[0]?.kind ?? 'explicit',
        tag: row.tag,
      },
    ];
  });
  const sentIds = new Set(filters.map((f) => baseId(f.id)));
  const unsent = unsentStats(value.preset ?? [], sentIds, { mods, style, attributed });
  return { stats: [...stats, ...unsent], attributed };
};

/** Whether `rule`'s refusal text `error` names this line; false for a refusal that names no line. */
const namesLine = (rule: LineRule | null, error: string): ((line: string) => boolean) => {
  if (rule === null) {
    return () => false;
  }
  const named = error
    .slice(rule.prefix.length)
    .split('; ')
    .map((n) => (rule.marker === null ? n : n.slice(n.indexOf(rule.marker) + rule.marker.length)));
  return (line) => named.some((n) => n === line || matchesText(n, line));
};
type Outcome = AgentDoorOutcome<AgentItemFiltersAnswer>;

type AgentUnmappedLine = AgentItemFiltersAnswer['unmapped'][number];
type Reason = NonNullable<AgentUnmappedLine['reason']>;

/** Each line of `mods` as unmapped for `reason`, a veiled mod's as `unrevealed`. */
const unmappedOf = (mods: readonly Mod[], game: Game, reason: Reason): AgentUnmappedLine[] =>
  mods.flatMap((m) =>
    m.lines.map((line) => ({ line, kind: m.kind, reason: unheldReason(m, game, reason) })),
  );

/** The answer: the dropped lines, then each mod no stat holds, unmapped for `rest`. */
const answerOf = ({
  game,
  read,
  mods,
  dropped,
  rest,
}: {
  readonly game: Game;
  readonly read: Read;
  readonly mods: readonly Mod[];
  readonly dropped: readonly AgentUnmappedLine[];
  readonly rest: Reason;
}): Outcome => {
  const unheld = mods.filter((m) => !read.attributed.has(m.index));
  const unmapped = [...dropped, ...unmappedOf(unheld, game, rest)];
  return {
    ok: true,
    answer: {
      ok: true,
      ...(game === 'poe2' ? { game: 'poe2' as const } : {}),
      stats: read.stats,
      unmapped,
    },
  };
};

/**
 * Reads the copy; a refusal naming lines of the ask drops them (unmapped) and reads the rest again, at most MAX_READS
 * times. A refusal naming none of them is the item's own (its base, its rarity): loud, never unmapped.
 */
const filtersAnswer = (
  search: AgentItemSearch,
  request: AgentItemFiltersRequest,
  game: Game,
): Outcome => {
  const all = modsOf(request.mods);
  const veiled = all.filter((m) => isVeiled(m, game));
  const dropped = unmappedOf(veiled, game, 'unrevealed');
  let mods = all.filter((m) => !isVeiled(m, game));
  for (let reads = 0; reads < MAX_READS && mods.length > 0; reads += 1) {
    const read = search(copyOf(request, mods));
    if (read.ok) {
      const stats = statsOf(read.value, mods, styleOf(request));
      return answerOf({ game, read: stats, mods, dropped, rest: 'not-searched' });
    }
    const rule = lineRuleOf(read.error.reason);
    const unread = namesLine(rule, read.error.error);
    const named = mods.map((m) => ({ ...m, lines: m.lines.filter(unread) }));
    const hit = rule === null ? [] : unmappedOf(named, game, rule.reason);
    if (hit.length === 0) {
      const text = `${AGENT_PREFIX['item-filters']}the item does not read: ${read.error.error}`;
      return { ok: false, failure: { kind: 'bad-request', text } };
    }
    dropped.push(...hit);
    mods = mods
      .map((m) => ({ ...m, lines: m.lines.filter((l) => !unread(l)) }))
      .filter((m) => m.lines.length > 0);
  }
  return answerOf({
    game,
    read: { stats: [], attributed: new Set() },
    mods,
    dropped,
    rest: 'read-limit',
  });
};
export const readAgentItemFilters: (
  deps: AgentItemFiltersDeps,
  request: AgentItemFiltersRequest,
  signal: AbortSignal,
) => Promise<Outcome> = async (deps, request) => {
  const game = request.game ?? 'poe1';
  const search = game === 'poe2' ? deps.poe2 : deps.poe1;
  return Promise.resolve(
    search === undefined
      ? { ok: false, failure: { kind: 'not-served', path: PATH, peer: 'game-data' } }
      : filtersAnswer(search, request, game),
  );
};
