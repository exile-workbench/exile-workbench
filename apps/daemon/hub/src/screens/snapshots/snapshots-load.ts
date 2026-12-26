// The Snapshots loader (S31 R7, R8): /status, one page of 50 walks of the PoE1 league, and the picked one's items or the diff of two, no vue.
import {
  StashSnapshotItemsAnswerSchema,
  StashSnapshotsAnswerSchema,
  type LeagueId,
} from '@exile-workbench/contracts';
import {
  createMemory,
  readPoe1League,
  type LoaderDeps,
  type Memory,
  type Step,
} from '../stash/poe1-loader.ts';
import type { StashSnapshot } from '../stash/stash-view.ts';
import { diffSnapshots, type DiffRow, type StashItem } from './snapshot-diff.ts';

const PAGE = 50;
const ITEMS_PAGE = 500;

export type SnapshotsState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'no-league' }
  | { readonly kind: 'error'; readonly text: string; readonly off: boolean }
  | {
      readonly kind: 'ready';
      readonly league: LeagueId;
      /** Newest first. */
      readonly rows: readonly StashSnapshot[];
      /** 1 = the newest page. */
      readonly page: number;
      readonly next: number | null;
      readonly off: boolean;
      /** The newest read's failure beside the page held from before it, null with none. */
      readonly failure: string | null;
    };

export type SnapshotDetail =
  | { readonly kind: 'none' }
  | { readonly kind: 'loading' }
  | { readonly kind: 'error'; readonly text: string }
  /** S29 R16: the picked snapshots whose items are no longer kept, oldest first. */
  | { readonly kind: 'pruned'; readonly gone: readonly StashSnapshot[] }
  | {
      readonly kind: 'items';
      readonly snapshot: StashSnapshot;
      readonly items: readonly StashItem[];
    }
  | {
      readonly kind: 'diff';
      readonly from: StashSnapshot;
      readonly to: StashSnapshot;
      readonly rows: readonly DiffRow[];
    };

export type SnapshotsLoader = {
  /** /status, then the page on screen: mount, poll, resync and every stash.snapshot event. */
  readonly start: () => void;
  readonly older: () => void;
  readonly newer: () => void;
  /** Picks or drops a snapshot: one picked shows its items, two their diff, a third replaces the first. */
  readonly pick: (snapshot: StashSnapshot) => void;
  readonly dispose: () => void;
  readonly state: () => SnapshotsState;
  /** A list read is under way. */
  readonly reading: () => boolean;
  readonly picked: () => readonly StashSnapshot[];
  readonly detail: () => SnapshotDetail;
  readonly onChange: (listener: () => void) => () => void;
};

type Mem = {
  readonly current: SnapshotsState;
  /** The `before` of each page down to the one on screen: the newest page's is null. */
  readonly cursors: readonly (number | null)[];
  /** The cursors asked for: they become `cursors` once their page answers, and a refusal drops them. */
  readonly wanted: readonly (number | null)[];
  readonly league: LeagueId | null;
  readonly off: boolean;
  readonly seq: number;
  readonly reading: boolean;
  readonly picked: readonly StashSnapshot[];
  readonly detail: SnapshotDetail;
  readonly detailSeq: number;
  readonly disposed: boolean;
};

type Box = Memory<Mem> & { readonly deps: LoaderDeps };

const FIRST_PAGE = { cursors: [null], wanted: [null] } as const;
const NO_PICK = { picked: [], detail: { kind: 'none' } } as const;

// Only the newest list request of a live loader writes state.
const live = (box: Box, mine: number): boolean => {
  const { disposed, seq } = box.get();
  return !disposed && mine === seq;
};

const paint = (box: Box, mine: number, next: SnapshotsState): void => {
  if (live(box, mine)) {
    box.put({ current: next, reading: false });
  }
};

// The page held from before stays beside the failure, and its cursors with it.
const fail = (box: Box, mine: number, text: string): void => {
  const { current, cursors, off } = box.get();
  if (live(box, mine)) {
    box.put({ wanted: cursors });
  }
  paint(
    box,
    mine,
    current.kind === 'ready' ? { ...current, off, failure: text } : { kind: 'error', text, off },
  );
};

const readPage = async (box: Box, mine: number, league: LeagueId): Promise<void> => {
  const { wanted } = box.get();
  const before = wanted.at(-1) ?? null;
  const cursor = before === null ? '' : `&before=${String(before)}`;
  const path = `/stash/snapshots?league=${encodeURIComponent(league)}&limit=${String(PAGE)}${cursor}`;
  const r = await box.deps.read(path, StashSnapshotsAnswerSchema);
  if (r.kind !== 'ok') {
    fail(box, mine, box.deps.readErrorText(r));
    return;
  }
  if (!live(box, mine)) {
    return;
  }
  box.put({ cursors: wanted });
  renewPicks(box, r.value.snapshots);
  paint(box, mine, {
    kind: 'ready',
    league,
    rows: r.value.snapshots,
    page: wanted.length,
    next: r.value.next,
    off: box.get().off,
    failure: null,
  });
};

const fullRead = async (box: Box, mine: number): Promise<void> => {
  const { league, off } = await readPoe1League(box.deps);
  if (!live(box, mine)) {
    return;
  }
  box.put({ off: off ?? box.get().off });
  if (!league.ok) {
    fail(box, mine, league.text);
    return;
  }
  if (league.value !== box.get().league) {
    // Nothing of the old league stays: its page, its picks, its detail.
    box.put({
      current: { kind: 'loading' },
      league: league.value,
      ...FIRST_PAGE,
      ...NO_PICK,
      detailSeq: box.get().detailSeq + 1,
    });
  }
  if (league.value === null) {
    paint(box, mine, { kind: 'no-league' });
  } else {
    await readPage(box, mine, league.value);
  }
};

// A new list request: it alone may paint until the next one starts.
const run = (box: Box): void => {
  const mine = box.get().seq + 1;
  box.put({ seq: mine, reading: true });
  fullRead(box, mine).catch((cause: unknown) => {
    fail(box, mine, `the Snapshots read failed: ${String(cause)}`);
  });
};

const detailLive = (box: Box, mine: number): boolean => {
  const { disposed, detailSeq } = box.get();
  return !disposed && mine === detailSeq;
};

const paintDetail = (box: Box, mine: number, detail: SnapshotDetail): void => {
  if (detailLive(box, mine)) {
    box.put({ detail });
  }
};

/** A snapshot's whole list, null when its items are no longer kept. */
type ItemList = readonly StashItem[] | null;

// D-S31-2: a snapshot's whole list, page by page, dropped when the pick moved on.
const readItems = async (
  box: Box,
  mine: number,
  id: StashSnapshot['id'],
): Promise<Step<ItemList>> => {
  const items: StashItem[] = [];
  let after: string | null = null;
  do {
    const cursor: string = after === null ? '' : `&after=${encodeURIComponent(after)}`;
    const path = `/stash/snapshots/${String(id)}?limit=${String(ITEMS_PAGE)}${cursor}`;
    const r = await box.deps.read(path, StashSnapshotItemsAnswerSchema);
    if (r.kind !== 'ok') {
      return { ok: false, text: box.deps.readErrorText(r) };
    }
    if (r.value.itemsPruned === true) {
      return { ok: true, value: null };
    }
    items.push(...r.value.items);
    after = r.value.next;
  } while (after !== null && detailLive(box, mine));
  return { ok: true, value: items };
};

const itemsDetail = async (
  box: Box,
  mine: number,
  snapshot: StashSnapshot,
): Promise<SnapshotDetail> => {
  const read = await readItems(box, mine, snapshot.id);
  if (!read.ok) {
    return { kind: 'error', text: read.text };
  }
  return read.value === null
    ? { kind: 'pruned', gone: [snapshot] }
    : { kind: 'items', snapshot, items: read.value };
};

type Side = { readonly snapshot: StashSnapshot; readonly items: ItemList };

const diffOf = (from: Side, to: Side): SnapshotDetail =>
  from.items === null || to.items === null
    ? {
        kind: 'pruned',
        gone: [from, to].filter((side) => side.items === null).map((side) => side.snapshot),
      }
    : {
        kind: 'diff',
        from: from.snapshot,
        to: to.snapshot,
        rows: diffSnapshots(from.items, to.items),
      };

const diffDetail = async (
  box: Box,
  mine: number,
  pair: readonly [StashSnapshot, StashSnapshot],
): Promise<SnapshotDetail> => {
  const [from, to] = pair[0].id < pair[1].id ? pair : [pair[1], pair[0]];
  if (from.complete !== true || to.complete !== true) {
    return { kind: 'error', text: 'only two complete snapshots compare' };
  }
  const [a, b] = await Promise.all([readItems(box, mine, from.id), readItems(box, mine, to.id)]);
  if (!a.ok) {
    return { kind: 'error', text: a.text };
  }
  return b.ok
    ? diffOf({ snapshot: from, items: a.value }, { snapshot: to, items: b.value })
    : { kind: 'error', text: b.text };
};

const detailOf = async (
  box: Box,
  mine: number,
  picked: readonly StashSnapshot[],
): Promise<SnapshotDetail> => {
  const [first, second] = picked;
  if (first === undefined) {
    return { kind: 'none' };
  }
  return second === undefined
    ? itemsDetail(box, mine, first)
    : diffDetail(box, mine, [first, second]);
};

// The picked walks' detail, read anew: it alone may paint until the next one starts.
const showDetail = (box: Box): void => {
  const mine = box.get().detailSeq + 1;
  box.put({ detailSeq: mine });
  detailOf(box, mine, box.get().picked).then(
    (detail) => {
      paintDetail(box, mine, detail);
    },
    (cause: unknown) => {
      paintDetail(box, mine, { kind: 'error', text: `the read failed: ${String(cause)}` });
    },
  );
};

const pick = (box: Box, snapshot: StashSnapshot): void => {
  const { picked } = box.get();
  const rest = picked.filter((s) => s.id !== snapshot.id);
  const next = rest.length < picked.length ? rest : [...rest.slice(-1), snapshot];
  box.put({ picked: next, detail: { kind: 'loading' } });
  showDetail(box);
};

// A picked walk that closed since: its items and the diff it allows are read again.
const renewPicks = (box: Box, rows: readonly StashSnapshot[]): void => {
  const { picked } = box.get();
  const fresh = new Map(rows.map((s) => [s.id, s]));
  const renewed = picked.map((s) => fresh.get(s.id) ?? s);
  box.put({ picked: renewed });
  if (renewed.some((s, i) => s.complete !== picked[i]?.complete)) {
    showDetail(box);
  }
};

const older = (box: Box): void => {
  const { current, cursors } = box.get();
  if (current.kind === 'ready' && current.next !== null) {
    box.put({ wanted: [...cursors, current.next] });
    run(box);
  }
};

const newer = (box: Box): void => {
  const { cursors } = box.get();
  if (cursors.length > 1) {
    box.put({ wanted: cursors.slice(0, -1) });
    run(box);
  }
};

export const createSnapshotsLoader = (deps: LoaderDeps): SnapshotsLoader => {
  const memory = createMemory<Mem>({
    current: { kind: 'loading' },
    ...FIRST_PAGE,
    ...NO_PICK,
    league: null,
    off: false,
    seq: 0,
    reading: false,
    detailSeq: 0,
    disposed: false,
  });
  const box: Box = { ...memory, deps };
  return {
    start: () => {
      run(box);
    },
    older: () => {
      older(box);
    },
    newer: () => {
      newer(box);
    },
    pick: (snapshot) => {
      pick(box, snapshot);
    },
    dispose: () => {
      box.dropListeners();
      box.put({ disposed: true });
    },
    state: () => box.get().current,
    reading: () => box.get().reading,
    picked: () => box.get().picked,
    detail: () => box.get().detail,
    onChange: box.onChange,
  };
};
