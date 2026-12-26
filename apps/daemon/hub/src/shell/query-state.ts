// useQueryState (S14 HS5, R22): one filter, tab or sort of a screen kept in the address, so a reload and a step Back bring it back. Adapter over useHubRoute's query and setQuery.
import { computed, onScopeDispose, type WritableComputedRef } from 'vue';
import { gameOwnKeys, pageRoute, useHubRoute } from './route.ts';

/** The parser of a key that holds one of `list`'s texts. */
export const oneOf =
  <T extends string>(list: readonly T[]) =>
  (text: string): T | null =>
    list.find((value) => value === text) ?? null;

/**
 * Names the keys that mean something in one game only (a price range, a category of its market): while the calling
 * screen is mounted the header's game toggle drops them. A step Back to the other game's entry keeps its own.
 */
export const useGameOwnKeys = (keys: readonly string[]): void => {
  for (const key of keys) {
    gameOwnKeys.add(key);
  }
  onScopeDispose(() => {
    for (const key of keys) {
      gameOwnKeys.delete(key);
    }
  });
};

/**
 * A query key as a writable ref: `const level = useQueryState('level', 'info', asLevel)`.
 * `fallback` stands for an absent key and for a text `parse` answers null to, and is never written to the address.
 * A write replaces the address, with no history entry; the text is `String(value)`. `game` is the shell's own key.
 * Call it once in setup. Once the page has left the screen it keeps its last value and writes nothing.
 * @public the screens' filters, tabs and sorts use it.
 */
export const useQueryState = <T extends string | number | boolean>(
  key: string,
  fallback: NoInfer<T>,
  parse: (text: string) => T | null,
): WritableComputedRef<T> => {
  const route = pageRoute();
  const { query, setQuery } = useHubRoute();
  const { section, id } = route.value;
  const left = (): boolean => route.value.section !== section || route.value.id !== id;
  const read = (): T => {
    const text = query.value[key];
    return text === undefined ? fallback : (parse(text) ?? fallback);
  };
  const first = read();
  return computed<T>({
    get: (before) => (left() ? (before ?? first) : read()),
    set: (value) => {
      if (left()) {
        return;
      }
      const others = Object.fromEntries(Object.entries(query.value).filter(([k]) => k !== key));
      setQuery(value === fallback ? others : { ...others, [key]: String(value) }, 'replace');
    },
  });
};
