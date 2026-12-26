// D1 (10.12.2026, PoE2 1.0 eve): a stat id the trade site no longer lists makes it answer the whole search 400 (GGG code
// 2), so one dead line would fail the price. Before a paid PoE2 run, a line whose ids the client's held stats list
// lacks is unticked and named in a warning; the run is then the one of that line unticked by the user. The list is
// read from the client's memory only (no request on the click path); no list, a failed read or a short one drops
// nothing: liveListOf, heldLiveStatIds, withLiveStats, withLiveStatsRun (Decorator over S4's driver).
import type { PricingInput, runPricing } from '@exile-workbench/pricing';
import type { Trade2Client } from '@exile-workbench/trade';
import { z } from 'zod';
import { withWarningsAfter } from '../../price-warnings.ts';

type StatFilter = PricingInput['stats'][number];

/**
 * A held list under this many ids is no list (a cut or emptied answer): a tenth of the 8 237 distinct ids (8 317
 * entries, 3 655 of them `id|option`) of the live `/api/trade2/data/stats` read on 10.12.2026 through the daemon's proxy.
 */
export const MIN_LIVE_STAT_IDS = 823;

/**
 * The trade site's stats list as the guard reads it. GGG lists an option-valued stat in one of two shapes: one entry per
 * option, `id|option`, with no bare entry (trade2 always; PoE1 for most), or a bare id carrying `option.options` (PoE1's
 * pseudo tiers). `splitBases` holds the bare id of every split entry.
 */
export type LiveList = {
  readonly ids: ReadonlySet<string>;
  readonly splitBases: ReadonlySet<string>;
};

/** The PoE2 client's live list as last held, null when none is. */
export type LiveStatIds = () => Promise<LiveList | null>;

// The rows S4 writes into `query.filters` (property, waystone, empty modifier): never in the stats list.
const INTERNAL_PREFIX = 'item.';
// trade2 writes an option into the id (`Poe2TradeRequest.cs:369-372`); the list names such a stat the same way.
const OPTION_SEPARATOR = '|';

const StatsListSchema = z.array(
  z.looseObject({ entries: z.array(z.looseObject({ id: z.string() })) }),
);

/** The warning of a line left out because its stat is gone, in the words of game data's `ignoredLines`. */
export const deadLineWarning = (text: string): string =>
  `1 line is not in the search, the trade site no longer lists it: ${text}`;

/** The warning of a line left out because the site lists its stat but not the line's option value. */
const deadOptionWarning = (text: string): string =>
  `1 line is not in the search, the trade site does not list this choice of it: ${text}`;

/** An unticked line's warning: its option is the dead part when the site still lists one of its ids split. */
const droppedWarning = (stat: StatFilter, list: LiveList): string =>
  stat.option !== null && stat.tradeIds.some((id) => list.splitBases.has(id))
    ? deadOptionWarning(stat.text)
    : deadLineWarning(stat.text);

/** A data answer's `result` as a list, null when it is not GGG's shape or holds under the floor. */
export const liveListOf = (result: readonly unknown[]): LiveList | null => {
  const parsed = StatsListSchema.safeParse(result);
  if (!parsed.success) {
    return null;
  }
  const ids = new Set(parsed.data.flatMap((group) => group.entries.map((entry) => entry.id)));
  if (ids.size < MIN_LIVE_STAT_IDS) {
    return null;
  }
  const splitBases = new Set(
    [...ids].flatMap((id) => {
      const bar = id.indexOf(OPTION_SEPARATOR);
      return bar === -1 ? [] : [id.slice(0, bar)];
    }),
  );
  return { ids, splitBases };
};

/**
 * The client's stats list as held in its memory: a read under an aborted signal answers a held list younger than
 * `MEMO_FRESH_MS` on the client's monotonic clock and never asks a grant or sends (S3 R16, R26). Nothing is kept here:
 * a list read before a patch must not outlive that window, or stats new in the patch would be dropped as dead.
 */
export const heldLiveStatIds =
  (read: Trade2Client['tradeData'] | undefined): LiveStatIds =>
  async () => {
    if (read === undefined) {
      return null;
    }
    const held: { list: LiveList | null } = { list: null };
    try {
      const got = await read({
        name: 'stats',
        priority: 'click',
        origin: 'overlay',
        signal: AbortSignal.abort(),
      });
      held.list = got.ok ? liveListOf(got.value.answer.result) : null;
    } catch {
      // Fail-safe: a client that cannot answer from memory holds no list, so nothing is dropped.
    }
    return held.list;
  };

/**
 * A sent id is live when listed bare (a plain stat, or the `option.options` shape), or, as S4 sends an option-valued
 * stat (`id|option`, `stat-rows.ts` entryOf), when that split entry is listed. A line with no option on a stat listed
 * only split is live: the guard never drops what it cannot prove gone.
 */
const isLive = (id: string, option: number | null, list: LiveList): boolean => {
  if (id.startsWith(INTERNAL_PREFIX) || list.ids.has(id)) {
    return true;
  }
  return option === null
    ? list.splitBases.has(id)
    : list.ids.has(`${id}${OPTION_SEPARATOR}${String(option)}`);
};

const withLiveIds = (stat: StatFilter, list: LiveList): StatFilter => {
  if (stat.hidden || stat.disabled) {
    return stat;
  }
  const live = stat.tradeIds.filter((id) => isLive(id, stat.option, list));
  if (live.length === stat.tradeIds.length) {
    return stat;
  }
  // A line of several ids is a `count` group of min 1 over the same stat's kinds: its live ids still mean the line.
  return live.length === 0 ? { ...stat, disabled: true } : { ...stat, tradeIds: live };
};

/**
 * The input with every sent line whose ids the list lacks unticked (all of them dead) or narrowed (some), and one
 * warning per unticked line. No list, or nothing dead, answers the same input object.
 */
export const withLiveStats = (
  input: PricingInput,
  list: LiveList | null,
): { readonly input: PricingInput; readonly warnings: readonly string[] } => {
  if (list === null) {
    return { input, warnings: [] };
  }
  const stats = input.stats.map((stat) => withLiveIds(stat, list));
  if (stats.every((stat, n) => stat === input.stats[n])) {
    return { input, warnings: [] };
  }
  const warnings = stats
    .filter((stat, n) => stat.disabled && input.stats[n]?.disabled === false)
    .map((stat) => droppedWarning(stat, list));
  return { input: { ...input, stats }, warnings };
};

/**
 * The seam: S4's driver over the input with its dead lines unticked, so every rung of the run (rung 0, the oracle, each
 * relaxed search) sends the same set; their warnings go before the market's, which the paid ask appends after.
 */
export const withLiveStatsRun =
  (run: typeof runPricing, liveStatIds: LiveStatIds): typeof runPricing =>
  async (input, ctx, deps) => {
    const live = withLiveStats(input, await liveStatIds());
    return withWarningsAfter(await run(live.input, ctx, deps), live.warnings);
  };
