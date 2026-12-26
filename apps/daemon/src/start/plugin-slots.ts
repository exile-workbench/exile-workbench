// Who fills a slot of a built-in Hub screen (S48 R33, D-S48-18): asked at each read of the rows, so a plugin that goes off gives its slot to the next one.
import type { PluginManifest, PluginSlotRow } from '@exile-workbench/contracts/plugins';
import type { PluginRowState } from './plugin-rows.ts';

/** What the choice reads of a plugin: `PluginEntry` meets it. */
type SlotSource = {
  readonly name: string;
  readonly found: { readonly manifest: PluginManifest | null };
  readonly row: Pick<PluginRowState, 'state'>;
};

/** A served file's hashed URL, null while the plugin's files were not served. */
export type PluginUrlOf = (plugin: string, file: string) => string | null;

type View = Omit<PluginSlotRow, 'takenBy'> & {
  readonly plugin: string;
  /** Ready and served: only such a view contends. */
  readonly offered: boolean;
};

const viewsOf = ({ name, found, row }: SlotSource, urlOf: PluginUrlOf): readonly View[] =>
  (found.manifest?.slots ?? []).flatMap(({ slot, games, page }) => {
    const url = urlOf(name, page);
    const offered = row.state() === 'ready' && url !== null;
    return games.map((game) => ({ plugin: name, slot, game, page: url, offered }));
  });

const placeOf = ({ slot, game }: Pick<View, 'slot' | 'game'>): string => `${slot} ${game}`;

/** R33: one plugin's `slots`, undefined when its manifest declares none; `entries` is every plugin in load order. */
export const slotRowsOf = (
  entry: SlotSource,
  entries: readonly SlotSource[],
  urlOf: PluginUrlOf,
): readonly PluginSlotRow[] | undefined => {
  if (entry.found.manifest?.slots === undefined) {
    return undefined;
  }
  const offers = entries.flatMap((each) => viewsOf(each, urlOf)).filter((view) => view.offered);
  return viewsOf(entry, urlOf).map((own) => {
    const { plugin, slot, game, page, offered } = own;
    const first = offers.find((view) => placeOf(view) === placeOf(own));
    const taken = offered && first !== undefined && first.plugin !== plugin;
    return { slot, game, page, takenBy: taken ? first.plugin : null };
  });
};
