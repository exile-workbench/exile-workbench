// useHubGame (S14 HS5, R22): the page's game, from the URL, else the stored pick, else PoE2. A switch rewrites the hash by replaceState without the keys that are one game's own, and stores the pick.
import type { HubGame } from '@exile-workbench/contracts';
import { computed, type ComputedRef } from 'vue';
import { GAME_KEY, gameOwnKeys, initialGame, pageRoute, writeRoute } from './route.ts';

export const useHubGame = (): {
  game: ComputedRef<HubGame>;
  setGame: (next: HubGame) => void;
} => {
  const route = pageRoute();
  const game = computed(() => initialGame(route.value.game, window.localStorage.getItem(GAME_KEY)));
  return {
    game,
    setGame: (next) => {
      const query = Object.fromEntries(
        Object.entries(route.value.query).filter(
          ([key]) => next === game.value || !gameOwnKeys.has(key),
        ),
      );
      window.localStorage.setItem(GAME_KEY, next);
      writeRoute({ ...route.value, query, game: next }, 'replace');
    },
  };
};
