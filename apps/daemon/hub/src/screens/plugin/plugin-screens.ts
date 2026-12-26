// The plugin screen kind (S48 R13, D-S48-5): every screen a plugin's step registered (module `plugin.<id>`) mounts the one generic PluginScreen with the plugin's name; SCREENS keeps the built-in screens only.
import { h, type Component, type FunctionalComponent } from 'vue';
import type { HubGame } from '@exile-workbench/contracts';
import type { RegisteredScreen } from '../../shell/nav.ts';
import PluginScreen from './PluginScreen.vue';

/** The ids of the screens plugins registered, in registration order. */
export const pluginScreenIds = (screens: readonly RegisteredScreen[]): readonly string[] =>
  screens.filter((screen) => screen.module === `plugin.${screen.id}`).map((screen) => screen.id);

type ScreenProps = { readonly game: HubGame; readonly query: Readonly<Record<string, string>> };

const screenFor = (page: Component, name: string): Component => {
  const screen: FunctionalComponent<ScreenProps> = (props) =>
    h(page, { name, game: props.game, query: props.query });
  screen.props = ['game', 'query'];
  return screen;
};

/** One loader per plugin screen id, beside SCREENS' lines. The component comes with the shell: as a chunk it could not load while the daemon is down. */
export const pluginLoaders = (
  ids: readonly string[],
): Readonly<Record<string, () => Promise<Component>>> =>
  Object.fromEntries(
    ids.map((id) => [id, async () => Promise.resolve(screenFor(PluginScreen, id))]),
  );
