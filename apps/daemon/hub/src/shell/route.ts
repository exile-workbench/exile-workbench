// The Hub route (S14 HS5, R22): #/<section>/<id>[?<query>], `game` a reserved query key. Pure parse, landing and hash functions, and useHubRoute over window.location and history.
import type { HubGame } from '@exile-workbench/contracts';
import { computed, readonly, ref, type Ref } from 'vue';
import type { NavSection, RegisteredScreen } from './nav.ts';

export type Route = {
  readonly section: string;
  readonly id: string;
  readonly query: Readonly<Record<string, string>>;
  readonly game: HubGame | null;
};

const asGame = (value: string | null): HubGame | null =>
  value === 'poe1' || value === 'poe2' ? value : null;

/** Parses `#/<section>/<id>?<query>`: missing parts are empty strings, `game` leaves the query. */
export const parseRoute = (hash: string): Route => {
  const body = hash.startsWith('#') ? hash.slice(1) : hash;
  const [path = '', search = ''] = body.split('?', 2);
  const [, section = '', id = ''] = path.split('/');
  const params = new URLSearchParams(search);
  const query = Object.fromEntries([...params].filter(([key]) => key !== 'game'));
  return { section, id, query, game: asGame(params.get('game')) };
};

/** The screen the route names when the nav shows it under that section, else the first shown screen. */
export const landing = (route: Route, nav: readonly NavSection[]): RegisteredScreen | undefined =>
  nav
    .find((group) => group.section === route.section)
    ?.items.find((screen) => screen.id === route.id) ?? nav[0]?.items[0];

export const hashOf = (
  section: string,
  id: string,
  query: Readonly<Record<string, string>>,
  game: HubGame,
  // eslint-disable-next-line @typescript-eslint/max-params -- the S14 plan's seam signature
): string => {
  const params = new URLSearchParams({ game, ...query });
  return `#/${section}/${id}?${params.toString()}`;
};

/** The URL's game, else the stored pick, else PoE2 (D-S14-5). */
export const initialGame = (urlGame: HubGame | null, stored: string | null): HubGame =>
  urlGame ?? asGame(stored) ?? 'poe2';

export const GAME_KEY = 'hub-game';

/** The query keys the mounted screen named its game's own (useGameOwnKeys): a game toggle drops them. */
export const gameOwnKeys = new Set<string>();

// The page's one route, read from the hash and kept in step with hashchange and popstate.
const current = ref<Route>({ section: '', id: '', query: {}, game: null });
const listening = { on: false };

const sync = (): void => {
  current.value = parseRoute(window.location.hash);
};

/** The page route, live: the shell reads section and id, a screen its query. */
export const pageRoute = (): Readonly<Ref<Route>> => {
  if (!listening.on) {
    listening.on = true;
    sync();
    window.addEventListener('hashchange', sync);
    window.addEventListener('popstate', sync);
  }
  return readonly(current);
};

/** Writes the hash: `replace` adds no history entry, `push` one. */
export const writeRoute = (next: Route & { game: HubGame }, how: 'replace' | 'push'): void => {
  const hash = hashOf(next.section, next.id, next.query, next.game);
  if (how === 'push') {
    window.history.pushState(null, '', hash);
  } else {
    window.history.replaceState(null, '', hash);
  }
  current.value = next;
};

/** HS5: the screen's query and its writer. A filter writes with 'replace', never a history entry. */
export const useHubRoute = (): {
  query: Readonly<Ref<Readonly<Record<string, string>>>>;
  setQuery: (next: Readonly<Record<string, string>>, how: 'replace' | 'push') => void;
} => {
  const route = pageRoute();
  // Derived from the page route, so a back or forward step moves the query with it.
  const query = computed(() => route.value.query);
  return {
    query,
    setQuery: (next, how) => {
      const game = initialGame(route.value.game, window.localStorage.getItem(GAME_KEY));
      writeRoute({ ...route.value, query: next, game }, how);
    },
  };
};
