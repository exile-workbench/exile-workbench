// The Stash loader (S31 R5, R6): /status, then the tabs and every snapshot of the PoE1 league, one paint, and the tracked write, no vue.
import {
  StashSnapshotsAnswerSchema,
  StashTabsAnswerSchema,
  type LeagueId,
  type StashTabsAnswer,
} from '@exile-workbench/contracts';
import {
  createMemory,
  readPoe1League,
  type LoaderDeps,
  type Memory,
  type Step,
} from './poe1-loader.ts';
import { trackFailureText, type StashSnapshot, type StashTab } from './stash-view.ts';

/** The route's longest page. */
const PAGE = 200;
/** D23: the most walks the chart spans, about three weeks of one every ten minutes. */
const MOST = 3000;

type Ready = {
  readonly kind: 'ready';
  readonly league: LeagueId;
  readonly tabs: readonly StashTab[];
  /** TS-MOD-25: the daemon cut the tab list at its cap. */
  readonly tabsCut: boolean;
  /** Newest first. */
  readonly snapshots: readonly StashSnapshot[];
  readonly off: boolean;
  /** The newest read's failure beside the rows held from before it, null with none. */
  readonly failure: string | null;
};

export type StashState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'no-league' }
  | { readonly kind: 'error'; readonly text: string; readonly off: boolean }
  | Ready;

/** The tracked switches: the tabs a write is in flight for, and each tab's last refused write. */
export type StashWrites = {
  readonly busy: ReadonlySet<string>;
  readonly failed: ReadonlyMap<string, string>;
};

export type StashLoader = {
  /** /status, then both lists: mount, poll, resync and every stash.snapshot event. */
  readonly start: () => void;
  /** R6: one PUT per press, none while the tab's last one is in flight. */
  readonly track: (tabId: string, next: { readonly tracked: boolean }) => void;
  readonly dispose: () => void;
  readonly state: () => StashState;
  readonly writes: () => StashWrites;
  /** A read is under way. */
  readonly reading: () => boolean;
  readonly onChange: (listener: () => void) => () => void;
};

type Mem = {
  readonly current: StashState;
  readonly writes: StashWrites;
  readonly off: boolean;
  readonly seq: number;
  /** The newest read has not painted yet. */
  readonly reading: boolean;
  readonly disposed: boolean;
};

type Box = Memory<Mem> & { readonly deps: LoaderDeps };

// Only the newest request of a live loader writes state.
const live = (box: Box, mine: number): boolean => {
  const { disposed, seq } = box.get();
  return !disposed && mine === seq;
};

const paint = (box: Box, mine: number, next: StashState): void => {
  if (live(box, mine)) {
    box.put({ current: next, reading: false });
  }
};

// The rows held from before stay beside the failure.
const fail = (box: Box, mine: number, text: string): void => {
  const { current, off } = box.get();
  paint(
    box,
    mine,
    current.kind === 'ready' ? { ...current, off, failure: text } : { kind: 'error', text, off },
  );
};

const heldOf = (box: Box, league: LeagueId): readonly StashSnapshot[] => {
  const { current } = box.get();
  return current.kind === 'ready' && current.league === league ? current.snapshots : [];
};

// A page that meets a held row: the held rows older than the page complete the list.
const older = (
  held: readonly StashSnapshot[],
  page: readonly StashSnapshot[],
): readonly StashSnapshot[] | null => {
  const last = page.at(-1);
  return last !== undefined && held.some((s) => s.id === last.id)
    ? held.filter((s) => s.id < last.id)
    : null;
};

// D23: page after page down to the held rows, the league's end or the cap: the newest page alone on a refresh.
const readSnapshots = async (
  box: Box,
  mine: number,
  league: LeagueId,
): Promise<Step<readonly StashSnapshot[]>> => {
  const held = heldOf(box, league);
  const base = `/stash/snapshots?league=${encodeURIComponent(league)}&limit=${String(PAGE)}`;
  const rows: StashSnapshot[] = [];
  let next: number | null = null;
  do {
    const path: string = next === null ? base : `${base}&before=${String(next)}`;
    const r = await box.deps.read(path, StashSnapshotsAnswerSchema);
    if (r.kind !== 'ok') {
      return { ok: false, text: box.deps.readErrorText(r) };
    }
    rows.push(...r.value.snapshots);
    const rest = older(held, r.value.snapshots);
    rows.push(...(rest ?? []));
    next = rest === null ? r.value.next : null;
  } while (next !== null && rows.length < MOST && live(box, mine));
  return { ok: true, value: rows.slice(0, MOST) };
};

const readLists = async (box: Box, mine: number, league: LeagueId): Promise<void> => {
  const { read, readErrorText } = box.deps;
  const [tabs, snapshots] = await Promise.all([
    read(`/stash/tabs?league=${encodeURIComponent(league)}`, StashTabsAnswerSchema),
    readSnapshots(box, mine, league),
  ]);
  if (tabs.kind !== 'ok') {
    fail(box, mine, readErrorText(tabs));
  } else if (snapshots.ok) {
    paint(box, mine, {
      kind: 'ready',
      league,
      tabs: tabs.value.tabs,
      tabsCut: tabs.value.truncated === true,
      snapshots: snapshots.value,
      off: box.get().off,
      failure: null,
    });
  } else {
    fail(box, mine, snapshots.text);
  }
};

const fullRead = async (box: Box, mine: number): Promise<void> => {
  const { league, off } = await readPoe1League(box.deps);
  if (!live(box, mine)) {
    return;
  }
  box.put({ off: off ?? box.get().off });
  if (!league.ok) {
    fail(box, mine, league.text);
  } else if (league.value === null) {
    paint(box, mine, { kind: 'no-league' });
  } else {
    const { current } = box.get();
    if (current.kind === 'ready' && current.league !== league.value) {
      box.put({ current: { kind: 'loading' } });
    }
    await readLists(box, mine, league.value);
  }
};

// A new read: it alone may paint until the next one starts.
const run = (box: Box): void => {
  const mine = box.get().seq + 1;
  box.put({ seq: mine, reading: true });
  fullRead(box, mine).catch((cause: unknown) => {
    fail(box, mine, `the Stash read failed: ${String(cause)}`);
  });
};

const without = (busy: ReadonlySet<string>, tabId: string): ReadonlySet<string> =>
  new Set([...busy].filter((id) => id !== tabId));

// The written tab's outcome.
const settle = (
  box: Box,
  put: { readonly tabId: string; readonly failure: string | null },
): void => {
  const { writes } = box.get();
  const failed = new Map(writes.failed);
  if (put.failure === null) {
    failed.delete(put.tabId);
  } else {
    failed.set(put.tabId, put.failure);
  }
  box.put({ writes: { busy: without(writes.busy, put.tabId), failed } });
};

// Only the written tab of the league on screen: an answer overtaken by another tab's write holds that tab's old switch.
const adopt = (box: Box, tabId: string, answer: StashTabsAnswer): void => {
  const { current } = box.get();
  const written = answer.tabs.find((tab) => tab.id === tabId);
  if (current.kind === 'ready' && current.league === answer.league && written !== undefined) {
    const tabs = current.tabs.map((tab) => (tab.id === tabId ? written : tab));
    box.put({ current: { ...current, tabs } });
  }
};

const write = async (
  box: Box,
  held: Ready,
  put: { readonly tabId: string; readonly tracked: StashTab['tracked'] },
): Promise<void> => {
  const { tabId, tracked } = put;
  const path = `/stash/tabs/${encodeURIComponent(tabId)}?league=${encodeURIComponent(held.league)}`;
  const body = { tracked };
  const r = await box.deps.read(path, StashTabsAnswerSchema, { method: 'PUT', body });
  if (box.get().disposed) {
    return;
  }
  settle(box, { tabId, failure: r.kind === 'ok' ? null : trackFailureText(r) });
  if (r.kind === 'ok') {
    adopt(box, tabId, r.value);
  }
  // A read asked before this answer may hold the old switch.
  if (box.get().reading) {
    run(box);
  }
};

const track = (box: Box, tabId: string, next: { readonly tracked: boolean }): void => {
  const { current, writes } = box.get();
  if (current.kind !== 'ready' || writes.busy.has(tabId)) {
    return;
  }
  const failed = new Map(writes.failed);
  failed.delete(tabId);
  box.put({ writes: { busy: new Set([...writes.busy, tabId]), failed } });
  write(box, current, { tabId, tracked: next.tracked }).catch((cause: unknown) => {
    settle(box, { tabId, failure: `the write failed: ${String(cause)}` });
  });
};

export const createStashLoader = (deps: LoaderDeps): StashLoader => {
  const memory = createMemory<Mem>({
    current: { kind: 'loading' },
    writes: { busy: new Set(), failed: new Map() },
    off: false,
    seq: 0,
    reading: false,
    disposed: false,
  });
  const box: Box = { ...memory, deps };
  return {
    start: () => {
      run(box);
    },
    track: (tabId, next) => {
      track(box, tabId, next);
    },
    dispose: () => {
      box.dropListeners();
      box.put({ disposed: true });
    },
    state: () => box.get().current,
    writes: () => box.get().writes,
    reading: () => box.get().reading,
    onChange: box.onChange,
  };
};
