// One walk of the user's PoE1 stash (S29 R9-R12): the tab list, one call per other tracked tab in tab order, each tab's
// items priced and written, then one close. Nothing is written before the list answered whole.
import {
  itemSummaryOf,
  type JsonObject,
  type LeagueId,
  type Result,
  type StashItem,
  type StashItemsAnswer,
  type StashTab,
} from '@exile-workbench/contracts';
import type { StashItemRow, StashStore, StashTabRow } from '@exile-workbench/store';
import type { ClientError, Poe1TradeClient } from '@exile-workbench/trade';
import type { TickOutcome } from '@exile-workbench/workers';
import { clientErrorText, clientErrorYields } from '../../client-error.ts';
import type { JobLog } from '../../job-log.ts';
import { priceItems, type StashItemToPrice, type StashPass } from './price.ts';

/** The job's name and bank origin (E8). */
export const STASH_ORIGIN = 'stash-watch-poe1';

export type StashWalk = {
  readonly store: Pick<
    StashStore,
    'upsertTabs' | 'tabs' | 'openSnapshot' | 'writeTabItems' | 'closeSnapshot'
  >;
  readonly stashTabs: Poe1TradeClient['stashTabs'];
  readonly league: LeagueId;
  readonly account: string;
  readonly pass: StashPass | null;
  readonly signal: AbortSignal;
  readonly nowMs: () => number;
  readonly log: JobLog;
  readonly publish: (kind: 'stash.snapshot', data: JsonObject) => void;
};

type Listed = {
  readonly tabs: readonly StashTab[];
  /** Tab 0's, of the same answer. */
  readonly items: readonly StashItem[];
};

type Opened = { readonly id: number; readonly tabs: readonly [StashTab, ...StashTab[]] };

/** Why a walk stopped, as its row keeps it, and whether the tick yields for it. */
type Cut = { readonly error: string; readonly yields: boolean };

type Walked = {
  readonly tabs: number;
  readonly items: number;
  readonly unpriced: number;
  readonly approx: number;
  /** Null with no pass: an unpriced stash has no total. */
  readonly totalChaos: number | null;
  readonly cut: Cut | null;
};

/** R9: every call asks the tab list too, so an answer names the tab its index holds. */
const call = async (walk: StashWalk, tabIndex: number) =>
  walk.stashTabs({
    tabIndex,
    withTabs: true,
    league: walk.league,
    account: walk.account,
    priority: 'background',
    origin: STASH_ORIGIN,
    signal: walk.signal,
  });

const listFailed = (walk: StashWalk, error: ClientError): TickOutcome => {
  walk.log.warn({ event: 'stash-watch.list-failed', error: clientErrorText(error) });
  return clientErrorYields(error) ? 'yielded' : 'failed';
};

/** A list shorter than GGG's own count is no list: a walk of it would read as a smaller stash. */
const wholeList = (answer: StashItemsAnswer): Listed | null => {
  const { tabs, numTabs, items } = answer;
  return tabs === undefined || tabs.length === 0 || tabs.length < numTabs ? null : { tabs, items };
};

const listTabs = async (walk: StashWalk): Promise<Result<Listed, TickOutcome>> => {
  const answer = await call(walk, 0);
  if (!answer.ok) {
    return { ok: false, error: listFailed(walk, answer.error) };
  }
  const listed = wholeList(answer.value);
  if (listed === null) {
    walk.log.warn({ event: 'stash-watch.list-partial', numTabs: answer.value.numTabs });
    return { ok: false, error: 'failed' };
  }
  return { ok: true, value: listed };
};

const BYTE_MAX = 255;

const hexByte = (value: number): string =>
  Math.round(Math.min(Math.max(value, 0), BYTE_MAX))
    .toString(16)
    .padStart(2, '0');

const colourOf = ({ colour }: StashTab): string | null =>
  colour === undefined ? null : `#${[colour.r, colour.g, colour.b].map(hexByte).join('')}`;

const listedRows = async (
  walk: StashWalk,
  listed: Listed,
): Promise<Result<readonly StashTabRow[], { readonly code: string }>> => {
  const drafts = listed.tabs.map((tab) => ({
    id: tab.id,
    name: tab.n,
    type: tab.type,
    tabIndex: tab.i,
    colour: colourOf(tab),
  }));
  const upserted = await walk.store.upsertTabs(walk.league, drafts, walk.nowMs());
  return upserted.ok ? walk.store.tabs(walk.league) : upserted;
};

/** The tabs to walk: the list's own indexes in order, never a stored one, so a tab gone from the list is not walked. */
const trackedOf = (listed: Listed, rows: readonly StashTabRow[]): readonly StashTab[] => {
  const tracked = new Set(rows.filter((row) => row.tracked).map((row) => row.id));
  return listed.tabs.filter((tab) => tracked.has(tab.id)).toSorted((a, b) => a.i - b.i);
};

/** The list upserted, `tracked` read once for the whole walk (D-S29-8), the snapshot opened: null when no tab is tracked. */
const openWalk = async (
  walk: StashWalk,
  listed: Listed,
): Promise<Result<Opened | null, { readonly code: string }>> => {
  const rows = await listedRows(walk, listed);
  if (!rows.ok) {
    return rows;
  }
  const [first, ...rest] = trackedOf(listed, rows.value);
  if (first === undefined) {
    return { ok: true, value: null };
  }
  const opened = await walk.store.openSnapshot(walk.league, walk.nowMs());
  return opened.ok ? { ok: true, value: { id: opened.value, tabs: [first, ...rest] } } : opened;
};

/** The answer's own list says whose items these are: a tab added, removed or moved during the walk shifts the indexes. */
const isTabAt = (answer: StashItemsAnswer, tab: StashTab): boolean =>
  answer.tabs?.find((listed) => listed.i === tab.i)?.id === tab.id;

const itemsOf = async (
  walk: StashWalk,
  listed: Listed,
  tab: StashTab,
): Promise<Result<readonly StashItem[], Cut>> => {
  if (tab.i === 0) {
    return { ok: true, value: listed.items };
  }
  const answer = await call(walk, tab.i);
  if (!answer.ok) {
    const { error } = answer;
    const yields = clientErrorYields(error);
    return { ok: false, error: { error: clientErrorText(error), yields } };
  }
  return isTabAt(answer.value, tab)
    ? { ok: true, value: answer.value.items }
    : { ok: false, error: { error: 'tab moved', yields: true } };
};

/** An item moved between tabs during the walk would count twice: true when an id repeats, `seen` keeping the rest. */
const repeats = (seen: Set<string>, items: readonly StashItem[]): boolean => {
  const before = seen.size;
  for (const item of items) {
    seen.add(item.id);
  }
  return seen.size < before + items.length;
};

const draftOf = (item: StashItem): StashItemToPrice => ({
  itemId: item.id,
  typeLine: item.typeLine,
  baseType: item.baseType,
  name: item.name,
  frameType: item.frameType,
  stackSize: item.stackSize ?? null,
  ilvl: item.ilvl ?? null,
  // S29 R14a: the modifier lines GGG lists, each member read on its own, for the price only.
  mods: itemSummaryOf(item, item.id).mods,
});

/** One tab priced and written, or why the walk stops at it. */
const walkTab = async (
  walk: StashWalk,
  id: number,
  o: { readonly tab: StashTab; readonly items: readonly StashItem[]; readonly seen: Set<string> },
): Promise<Result<ReturnType<typeof priceItems>, Cut>> => {
  if (repeats(o.seen, o.items)) {
    return { ok: false, error: { error: 'item repeated', yields: true } };
  }
  const priced = priceItems(o.items.map(draftOf), walk.pass);
  const written = await walk.store.writeTabItems(id, o.tab.id, priced.items);
  return written.ok
    ? { ok: true, value: priced }
    : { ok: false, error: { error: `store ${written.error.code}`, yields: false } };
};

const added = (done: Walked, priced: ReturnType<typeof priceItems>): Walked => {
  const count = (kind: StashItemRow['matchKind']): number =>
    priced.items.filter((item) => item.matchKind === kind).length;
  return {
    tabs: done.tabs + 1,
    items: done.items + priced.items.length,
    unpriced: done.unpriced + count('none'),
    approx: done.approx + count('approx'),
    totalChaos: priced.totalChaos === null ? null : (done.totalChaos ?? 0) + priced.totalChaos,
    cut: null,
  };
};

const walkTabs = async (walk: StashWalk, listed: Listed, opened: Opened): Promise<Walked> => {
  const seen = new Set<string>();
  let done: Walked = { tabs: 0, items: 0, unpriced: 0, approx: 0, totalChaos: null, cut: null };
  for (const tab of opened.tabs) {
    const items = await itemsOf(walk, listed, tab);
    const priced = items.ok
      ? await walkTab(walk, opened.id, { tab, items: items.value, seen })
      : items;
    if (!priced.ok) {
      return { ...done, cut: priced.error };
    }
    done = added(done, priced.value);
  }
  return done;
};

/** R10, R11: the one close, then its event: never before the row commits (CR6). */
const closeWalk = async (walk: StashWalk, id: number, walked: Walked): Promise<TickOutcome> => {
  const { cut, ...counts } = walked;
  const passAtMs = walk.pass?.atMs ?? null;
  const at = { tabsWalked: walked.tabs, closedAtMs: walk.nowMs(), passAtMs };
  const closed = await walk.store.closeSnapshot(
    id,
    cut === null
      ? {
          ...at,
          complete: true,
          totalChaos: walked.totalChaos,
          divineChaos: walk.pass?.divine ?? null,
          itemCounts: { priced: walked.items - walked.unpriced, total: walked.items },
        }
      : { ...at, complete: false, error: cut.error },
  );
  if (!closed.ok) {
    walk.log.warn({ event: 'stash-watch.close-failed', snapshot: id });
    return 'failed';
  }
  walk.publish('stash.snapshot', { league: walk.league, id, complete: cut === null });
  walk.log.info({
    event: 'stash-watch.walked',
    snapshot: id,
    passAtMs,
    ...counts,
    error: cut?.error ?? null,
  });
  if (cut === null) {
    return 'changed';
  }
  return cut.yields ? 'yielded' : 'failed';
};

export const walkStash = async (walk: StashWalk): Promise<TickOutcome> => {
  const listed = await listTabs(walk);
  if (!listed.ok) {
    return listed.error;
  }
  const opened = await openWalk(walk, listed.value);
  if (!opened.ok) {
    walk.log.warn({ event: 'stash-watch.open-failed', code: opened.error.code });
    return 'failed';
  }
  if (opened.value === null) {
    return 'unchanged';
  }
  const walked = await walkTabs(walk, listed.value, opened.value);
  return closeWalk(walk, opened.value.id, walked);
};
