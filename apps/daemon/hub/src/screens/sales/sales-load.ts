// The Sales loader (S15b R20, R21, D-S15b-10): /status then /sales pages of 500 up to 20, a poll merging page 1 by key, no vue (D-S15bP-1).
import {
  LeagueIdSchema,
  SalesAnswerSchema,
  StatusSchema,
  type HubGame,
  type LeagueId,
  type SalesAnswer,
  type SalesRow,
  type Status,
} from '@exile-workbench/contracts';
import { GAME_LABEL, leagueOfGame } from '../../header-league.ts';
import type { HubRead, hubRead } from '../../shell/api.ts';
import { inWindow } from './sales-view.ts';

const PAGE_SIZE = 500;
const MAX_PAGES = 20;
const DEFAULT_WINDOW_MS = 30 * 86_400_000;
/** The widest KPI cell (R21): paging reads at least this far back under any bounded window. */
const KPI_REACH_MS = 30 * 86_400_000;

// The paging reach: the longer of the window and the 30 d cell, All unbounded (R20, B-C1).
const reachOf = (windowMs: number | null): number | null =>
  windowMs === null ? null : Math.max(windowMs, KPI_REACH_MS);

type Ready = {
  readonly kind: 'ready';
  readonly league: LeagueId;
  readonly rows: readonly SalesRow[];
  readonly windowMs: number | null;
  /** The 20th page still had a next: the rows are the first 10,000 sales. */
  readonly capped: boolean;
  readonly off: readonly string[];
  readonly nowMs: number;
};

export type SalesState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'no-league' }
  | { readonly kind: 'error'; readonly text: string; readonly off: readonly string[] }
  | Ready;

export type SalesLoaderDeps = {
  readonly read: typeof hubRead;
  readonly readErrorText: (r: HubRead<unknown>) => string;
  readonly nowMs: () => number;
  /** S31 R2: the screen's game, sent on every ledger path. Absent: PoE2, its paths without `game` (D-S31P-1). */
  readonly game?: HubGame;
};

export type SalesLoader = {
  readonly start: () => void;
  readonly poll: () => void;
  readonly resync: () => void;
  readonly setWindow: (ms: number | null) => void;
  readonly dispose: () => void;
  readonly state: () => SalesState;
  readonly onChange: (listener: () => void) => () => void;
};

// One loader's memory: no module-level state (the spec's runtime lifecycle).
type Mem = {
  readonly current: SalesState;
  readonly windowMs: number | null;
  readonly league: LeagueId | null;
  readonly off: readonly string[];
  readonly seq: number;
  readonly disposed: boolean;
};

type Box = {
  readonly deps: SalesLoaderDeps;
  readonly listeners: Set<() => void>;
  readonly get: () => Mem;
  readonly set: (patch: Partial<Mem>) => void;
};

// A step's outcome: its value, or the failed read's banner sentence.
type Step<T> =
  { readonly ok: true; readonly value: T } | { readonly ok: false; readonly text: string };

const keyOf = (row: SalesRow): string => `${row.listingId}:${String(row.soldAt)}`;

/** The worker Badges: the game's sales-watch absent from /status or disabled (D-S15b-11). */
const offOf = (status: Status, game: HubGame): readonly string[] =>
  status.workers.some((w) => w.name === `sales-watch-${game}` && w.enabled) ? [] : ['sales-watch'];

const gameOf = (deps: SalesLoaderDeps): HubGame => deps.game ?? 'poe2';

// Only the newest request of a live loader writes state (R15, R16).
const live = (box: Box, mine: number): boolean => {
  const { disposed, seq } = box.get();
  return !disposed && mine === seq;
};

const paint = (box: Box, mine: number, next: SalesState): void => {
  if (!live(box, mine)) {
    return;
  }
  box.set({ current: next });
  for (const listener of box.listeners) {
    listener();
  }
};

const fail = (box: Box, mine: number, text: string): void => {
  paint(box, mine, { kind: 'error', text, off: box.get().off });
};

const readPage = async (
  deps: SalesLoaderDeps,
  at: LeagueId,
  before: string | null,
): Promise<Step<SalesAnswer>> => {
  const cursor = before === null ? '' : `&before=${encodeURIComponent(before)}`;
  const game = deps.game === undefined ? '' : `game=${deps.game}&`;
  const path = `/sales?${game}league=${encodeURIComponent(at)}&limit=${String(PAGE_SIZE)}${cursor}`;
  const r = await deps.read(path, SalesAnswerSchema);
  return r.kind === 'ok'
    ? { ok: true, value: r.value }
    : { ok: false, text: deps.readErrorText(r) };
};

// Pages from `first` (already read, or null to read page 1) while next is set and the page ends inside the reach, one paint after the last page.
const readPages = async (
  box: Box,
  mine: number,
  from: { readonly at: LeagueId; readonly first: SalesAnswer | null },
): Promise<void> => {
  const rows: SalesRow[] = [];
  let step: Step<SalesAnswer> =
    from.first === null ? await readPage(box.deps, from.at, null) : { ok: true, value: from.first };
  for (let n = 1; n <= MAX_PAGES; n += 1) {
    if (!live(box, mine)) {
      return;
    }
    if (!step.ok) {
      fail(box, mine, step.text);
      return;
    }
    const page = step.value;
    rows.push(...page.rows);
    const last = page.rows.at(-1);
    const nowMs = box.deps.nowMs();
    const more =
      page.next !== null &&
      (last === undefined || inWindow(last.soldAt, reachOf(box.get().windowMs), nowMs));
    if (!more || n === MAX_PAGES) {
      const { windowMs, off } = box.get();
      paint(box, mine, {
        kind: 'ready',
        league: from.at,
        rows,
        windowMs,
        capped: more,
        off,
        nowMs,
      });
      return;
    }
    step = await readPage(box.deps, from.at, page.next);
  }
};

// /status, then the pages: mount, resync, and any read while no league is held.
const fullRead = async (box: Box, mine: number): Promise<void> => {
  const r = await box.deps.read('/status', StatusSchema);
  if (!live(box, mine)) {
    return;
  }
  if (r.kind !== 'ok') {
    fail(box, mine, box.deps.readErrorText(r));
    return;
  }
  const game = gameOf(box.deps);
  box.set({ off: offOf(r.value, game) });
  const name = leagueOfGame(game, r.value.config);
  if (name === '') {
    box.set({ league: null });
    paint(box, mine, { kind: 'no-league' });
    return;
  }
  const parsed = LeagueIdSchema.safeParse(name);
  if (!parsed.success) {
    fail(box, mine, `the ${GAME_LABEL[game]} league "${name}" is not a league name`);
    return;
  }
  box.set({ league: parsed.data });
  await readPages(box, mine, { at: parsed.data, first: null });
};

// Page 1 merged on top by key, or a re-read from it when it shares no key with the held rows (R20).
const pollRead = async (box: Box, mine: number, held: Ready): Promise<void> => {
  const step = await readPage(box.deps, held.league, null);
  if (!live(box, mine)) {
    return;
  }
  if (!step.ok) {
    fail(box, mine, step.text);
    return;
  }
  const keys = new Set(held.rows.map(keyOf));
  const fresh = step.value.rows.filter((row) => !keys.has(keyOf(row)));
  if (fresh.length === step.value.rows.length && held.rows.length > 0) {
    await readPages(box, mine, { at: held.league, first: step.value });
    return;
  }
  if (fresh.length > 0) {
    paint(box, mine, { ...held, rows: [...fresh, ...held.rows], nowMs: box.deps.nowMs() });
  }
};

// A new request: it alone may paint until the next one starts.
const run = (box: Box, task: (mine: number) => Promise<void>): void => {
  const mine = box.get().seq + 1;
  box.set({ seq: mine });
  task(mine).catch((cause: unknown) => {
    fail(box, mine, `the Sales read failed: ${String(cause)}`);
  });
};

export const createSalesLoader = (deps: SalesLoaderDeps): SalesLoader => {
  let mem: Mem = {
    current: { kind: 'loading' },
    windowMs: DEFAULT_WINDOW_MS,
    league: null,
    off: [],
    seq: 0,
    disposed: false,
  };
  const box: Box = {
    deps,
    listeners: new Set(),
    get: () => mem,
    set: (patch) => {
      mem = { ...mem, ...patch };
    },
  };
  const full = async (mine: number): Promise<void> => fullRead(box, mine);
  return {
    start: () => {
      run(box, full);
    },
    poll: () => {
      const held = box.get().current;
      run(box, async (mine) => (held.kind === 'ready' ? pollRead(box, mine, held) : full(mine)));
    },
    resync: () => {
      run(box, full);
    },
    setWindow: (ms) => {
      box.set({ windowMs: ms });
      const { league: at } = box.get();
      run(box, async (mine) =>
        at === null ? full(mine) : readPages(box, mine, { at, first: null }),
      );
    },
    dispose: () => {
      box.set({ disposed: true });
      box.listeners.clear();
    },
    state: () => box.get().current,
    onChange: (listener) => {
      box.listeners.add(listener);
      return () => {
        box.listeners.delete(listener);
      };
    },
  };
};
