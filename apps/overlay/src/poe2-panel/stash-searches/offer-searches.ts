// Offers the ready stash searches to a stored PoE2 config once (S6 R48): two EE2 stash-search widgets of their own.
import { nextWmId } from '../next-wm-id.ts';
import { SORTING_SEARCHES, WAYSTONE_SEARCHES, type StashSearch } from './searches.ts';

type StoredWidget = Record<string, unknown>;

/** A hidden widget of EE2's `stash-search` type (its `StashSearchWidget`, written out: the type lives in the vendor tree). */
const widgetOf = (
  place: { readonly wmId: number; readonly x: number },
  wmTitle: string,
  searches: readonly StashSearch[],
): StoredWidget => ({
  wmId: place.wmId,
  wmType: 'stash-search',
  wmTitle,
  wmWants: 'hide',
  wmZorder: null,
  wmFlags: ['invisible-on-blur'],
  anchor: { pos: 'tl', x: place.x, y: 20 },
  enableHotkeys: true,
  entries: searches.map(({ name, text }, at) => ({ id: at + 1, name, text, hotkey: null })),
});

/**
 * Adds the two widgets and marks the config, so what the user deletes, renames or edits stays theirs at every later start.
 * The upgrade that calls this serves APT's PoE1 config too: `coreCurrency` is a price-check member only EE2 has.
 */
export const offerStashSearches = (config: { readonly widgets: StoredWidget[] }): void => {
  const priceCheck = config.widgets.find((w) => w['wmType'] === 'price-check');
  if (priceCheck?.['coreCurrency'] === undefined || priceCheck['stashSearchesOffered'] === true) {
    return;
  }
  const wmId = nextWmId(config.widgets);
  config.widgets.push(
    widgetOf({ wmId, x: 50 }, 'Waystones', WAYSTONE_SEARCHES),
    widgetOf({ wmId: wmId + 1, x: 66 }, 'Stash sorting', SORTING_SEARCHES),
  );
  priceCheck['stashSearchesOffered'] = true;
};
