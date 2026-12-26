// The plugins' Hub half at the root (S48 R13, R31, D-S48-5, D-S48-8): their page files read before the server exists, and one screen per ready plugin with a served page, added before the root closes the screen list.
import type { HubScreen } from '@exile-workbench/contracts';
import type { FastifyBaseLogger } from 'fastify';
import { createFsAdapter } from './adapters/fs.ts';
import { readPluginAssets, type PluginAssets } from './modules/hub/index.ts';
import type { ScreenRegistry } from './screens-registry.ts';
import type { PluginEntry } from './start/plugins.ts';

/** R13, R31: the files of each loaded plugin, read once: its screen's and its views' apart, so a refused file, logged, takes only its own half down. */
export const readHubAssets = async (
  entries: readonly PluginEntry[],
  logger: Pick<FastifyBaseLogger, 'warn'>,
): Promise<PluginAssets> => {
  const deps = {
    fs: createFsAdapter(),
    warn: (fields: Readonly<Record<string, unknown>>, line: string) => {
      logger.warn(fields, line);
    },
  };
  const loaded = entries.flatMap(({ plugin, name, found: { dir, manifest } }) =>
    plugin === null || manifest === null
      ? []
      : [{ name, dir, hub: manifest.hub, slots: manifest.slots }],
  );
  const screens = await readPluginAssets(
    loaded.flatMap(({ name, dir, hub }) =>
      hub === undefined ? [] : [{ name, dir, page: hub.page, assets: hub.assets }],
    ),
    deps,
  );
  const views = await readPluginAssets(
    loaded.flatMap(({ name, dir, slots = [] }) => {
      const assets = slots.flatMap((view) => [view.page, ...view.assets]);
      return assets.length === 0 ? [] : [{ name, dir, page: null, assets }];
    }),
    deps,
  );
  return {
    files: new Map([...screens.files, ...views.files]),
    pages: screens.pages,
    urlOf: views.urlOf,
  };
};

// A plugin page serves both games: what it shows per game is the plugin's own business.
const screenOf = (entry: PluginEntry, pages: ReadonlyMap<string, string>): HubScreen | null => {
  const hub = entry.found.manifest?.hub;
  const shown = hub !== undefined && entry.row.state() === 'ready' && pages.has(entry.name);
  return shown
    ? {
        id: entry.name,
        section: hub.section,
        title: hub.title,
        games: ['poe1', 'poe2'],
        noData: {},
      }
    : null;
};

/** R13: a screen id a built-in screen holds is refused and logged; the plugin stays ready. */
export const addPluginScreens = (
  registry: Pick<ScreenRegistry, 'contextFor'>,
  parts: {
    readonly entries: readonly PluginEntry[];
    readonly pages: ReadonlyMap<string, string>;
    readonly logger: Pick<FastifyBaseLogger, 'warn'>;
  },
): void => {
  for (const entry of parts.entries) {
    const screen = screenOf(entry, parts.pages);
    if (screen !== null) {
      // Synchronous: the root closes the list right after this loop.
      try {
        registry.contextFor(`plugin.${entry.name}`).screen(screen);
      } catch (error) {
        parts.logger.warn({ plugin: entry.name, err: error }, 'plugin.hub-screen-refused');
      }
    }
  }
};
