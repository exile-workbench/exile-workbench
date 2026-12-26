// The Economy screen's walk (S15c R19, R20, R22, R30): paging the route, merging the poll, the query controls and the price ceiling. Pure.
import type { EconomyQuery, EconomyRow, EconomySort, HubGame } from '@exile-workbench/contracts';
import { GAME_LABEL } from '../../header-league.ts';
import { searchText } from '../shared/settled-text.ts';

/** R20: rows per page. */
export const ECONOMY_PAGE = 100;

export type EconomyControls = {
  readonly category: string | null;
  readonly q: string;
  readonly sort: EconomySort;
  readonly dir: 'asc' | 'desc';
  readonly minChaos: number;
};

export type EconomyWalk = {
  readonly rows: readonly EconomyRow[];
  readonly offset: number;
  readonly done: boolean;
  readonly pageSize: number;
  readonly endedEarly: boolean;
  readonly token: number;
};

type RowKeyed = Pick<EconomyRow, 'category' | 'name' | 'variant'>;

export const rowKey = (r: RowKeyed): string => `${r.category}|${r.name}|${r.variant ?? ''}`;

export const emptyWalk = (): EconomyWalk => ({
  rows: [],
  offset: 0,
  done: false,
  pageSize: 0,
  endedEarly: false,
  token: 0,
});

/** A control moved: page 1 under a new token, the page size learned again. */
export const resetWalk = (prev: EconomyWalk): EconomyWalk => ({
  ...emptyWalk(),
  token: prev.token + 1,
});

/** R20: append the page's unseen rows. Short, empty or adding nothing ends the walk. */
export const pageInto = (prev: EconomyWalk, page: readonly EconomyRow[]): EconomyWalk => {
  if (prev.done) {
    return prev;
  }
  const size = prev.pageSize > 0 ? prev.pageSize : page.length;
  const seen = new Set(prev.rows.map(rowKey));
  const fresh = page.filter((r) => {
    const key = rowKey(r);
    const known = seen.has(key);
    seen.add(key);
    return !known;
  });
  const stalled = fresh.length === 0;
  return {
    rows: [...prev.rows, ...fresh],
    offset: prev.offset + page.length,
    done: page.length === 0 || page.length < size || stalled,
    pageSize: size,
    endedEarly: page.length > 0 && page.length >= size && stalled,
    token: prev.token,
  };
};

/** R20: a page of an older question is dropped. */
export const applyPage = (
  walk: EconomyWalk,
  page: readonly EconomyRow[],
  token: number,
): EconomyWalk => (token === walk.token ? pageInto(walk, page) : walk);

/**
 * R22: a held key keeps its place and takes the fresh values, a new key goes after the last held key the page
 * names (the head when it names none), an absent key stays, and the walk's position is untouched.
 */
export const mergePollPage = (prev: EconomyWalk, page: readonly EconomyRow[]): EconomyWalk => {
  if (page.length === 0) {
    return prev;
  }
  const fresh = new Map(page.map((r) => [rowKey(r), r]));
  const held = new Set(prev.rows.map(rowKey));
  const before = new Map<string, EconomyRow[]>();
  let pending: EconomyRow[] = [];
  let lastHeld: string | null = null;
  for (const r of page) {
    const key = rowKey(r);
    if (held.has(key)) {
      before.set(key, pending);
      pending = [];
      lastHeld = key;
    } else {
      pending.push(r);
    }
  }
  const rows = prev.rows.flatMap((r) => {
    const key = rowKey(r);
    const tail = key === lastHeld ? pending : [];
    return [...(before.get(key) ?? []), fresh.get(key) ?? r, ...tail];
  });
  return { ...prev, rows: lastHeld === null ? [...pending, ...rows] : rows };
};

/** S31 R9: the texts of a state with no lines, the game named. */
export const unreadableLine = (game: HubGame): string =>
  // PoE1's answer is unreadable for a body that does not read and for a pass with no divine rate alike (R9).
  `the newest ${GAME_LABEL[game]} pass does not read${game === 'poe1' ? ', or carries no divine rate' : ''}`;

/** One page's query: an empty category or search is absent. */
export const economyRequest = (
  controls: EconomyControls,
  offset: number,
  game: HubGame = 'poe2',
): EconomyQuery => ({
  // D-S31P-2: PoE2's paths stay without a game key.
  ...(game === 'poe1' ? { game } : {}),
  ...(controls.category === null ? {} : { category: controls.category }),
  ...(controls.q === '' ? {} : { q: controls.q }),
  sort: controls.sort,
  dir: controls.dir,
  limit: ECONOMY_PAGE,
  offset,
  minChaos: controls.minChaos,
});

/** R19: a price of the address, null for a text that is no finite number >= 0. */
export const asPrice = (text: string): number | null => {
  const price = Number(text);
  return Number.isFinite(price) && price >= 0 ? price : null;
};
export const ECONOMY_SORTS = [
  'name',
  'category',
  'chaos',
  'last7',
] as const satisfies readonly EconomySort[];

// The route's own caps: a longer text of the address is refused whole.
export const Q_MAX = 100;
const CATEGORY_MAX = 64;
export const asSearch = (text: string): string => searchText(Q_MAX)(text);
export const asCategory = (text: string): string => text.slice(0, CATEGORY_MAX);

// The step's decimals, so 79.4 stays 79.4 and not 79.40000000000001.
const decimalsOf = (step: number): number => {
  const text = String(step);
  const dot = text.indexOf('.');
  return dot < 0 ? 0 : text.length - dot - 1;
};

/** R30: the highest loaded non-thin price (every row when all are thin), 0 with none. */
export const topOf = (rows: readonly EconomyRow[]): number => {
  const trusted = rows.filter((r) => !r.thin);
  return Math.max(0, ...(trusted.length > 0 ? trusted : rows).map((r) => r.chaos));
};

/** R30: the dearest line of the category is among the `rows` loaded under these controls: a floor hides it only with every line. */
export const seesDearest = (c: EconomyControls, rows: number): boolean =>
  c.q === '' && c.sort === 'chaos' && c.dir === 'desc' && (c.minChaos === 0 || rows > 0);

/** R30: the range's end: the highest price rounded up to the step, 1 with none. */
export const ceilingOf = (top: number, step: number): number =>
  top > 0 ? Number((Math.ceil(top / step) * step).toFixed(decimalsOf(step))) : 1;

/** R30: the range's upper thumb caps the loaded rows locally; null is no cap. */
export const shownRows = (
  rows: readonly EconomyRow[],
  cap: number | null,
): readonly EconomyRow[] => (cap === null ? rows : rows.filter((r) => r.chaos <= cap));
