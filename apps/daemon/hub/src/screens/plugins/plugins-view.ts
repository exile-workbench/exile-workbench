// The Plugins screen's pure parts (S48 R12, R21): the `plugins` section read from GET /settings, the section an Enable, a Disable or a cleared safe start writes, and each row's state chip.
import type { SettingsAnswer } from '@exile-workbench/contracts';
import {
  PluginsSettingsSchema,
  type PluginRow,
  type PluginSlot,
  type PluginsSettings,
  type PluginState,
} from '@exile-workbench/contracts/plugins';
import { GAME_LABEL } from '../../header-league.ts';

/** R12: the text an Enable shows first, word for word. */
export const TRUST_TEXT =
  "A plugin runs inside Exile Workbench and its overlay with your user's rights, can use the Hub's token and can write Exile Workbench's data. Enable only plugins you trust.";

export const RESTART_TEXT = 'Restart the daemon to apply';

export const RESTARTING_TEXT = 'Restarting the daemon';

/** The Restart button's tip: the overlay starts the daemon again; nothing else does. */
export const RESTART_TIP =
  'Exile Workbench starts the daemon again. A daemon started by hand stays stopped: start it again yourself.';

const none = (): PluginsSettings => ({ enabled: {}, safeStart: null, crashed: {} });

/** The section GET /settings lists, else nothing enabled. */
export const sectionOf = (answer: SettingsAnswer): PluginsSettings => {
  const value = answer.sections.find((section) => section.name === 'plugins')?.value;
  const parsed = PluginsSettingsSchema.safeParse(value ?? {});
  return parsed.success ? parsed.data : none();
};

export const isEnabled = (section: PluginsSettings, name: string): boolean =>
  Object.hasOwn(section.enabled, name);

/** An Enable or a Confirm records the version the user saw (R2's notice compares against it) and clears a kept crash (R17). */
export const withEnabled = (section: PluginsSettings, row: PluginRow): PluginsSettings => ({
  ...section,
  enabled: { ...section.enabled, [row.name]: { version: row.version ?? '0.0.0' } },
  crashed: Object.fromEntries(Object.entries(section.crashed).filter(([key]) => key !== row.name)),
});

export const withoutEnabled = (section: PluginsSettings, name: string): PluginsSettings => ({
  ...section,
  enabled: Object.fromEntries(Object.entries(section.enabled).filter(([key]) => key !== name)),
});

export const cleared = (section: PluginsSettings): PluginsSettings => ({
  ...section,
  safeStart: null,
});

/** A row the user can switch: its manifest was read, so it has a version to record. */
export const switchable = (row: PluginRow): boolean => row.version !== null;

export const STATE_CHIP = {
  ready: 'pos',
  failed: 'danger',
  off: 'default',
} as const satisfies Readonly<Record<PluginState, 'pos' | 'danger' | 'default'>>;

const SLOT_SCREEN = { 'market.meta': 'Meta' } as const satisfies Readonly<
  Record<PluginSlot, string>
>;

/** R33: why a ready plugin's view of a built-in screen is not shown, one line each. */
export const slotNotes = ({ state, slots = [] }: PluginRow): readonly string[] =>
  state !== 'ready'
    ? []
    : slots.flatMap(({ slot, game, page, takenBy }) => {
        const named = `Its ${SLOT_SCREEN[slot]} page for ${GAME_LABEL[game]}`;
        if (takenBy !== null) {
          return [`${named} is not shown: ${takenBy} fills that screen.`];
        }
        return page === null ? [`${named} could not be served. The Logs screen says why.`] : [];
      });

/** R12: a row's data folder as the screen shows it, relative to the daemon's data folder; the full path otherwise. */
export const shortFolder = (dataDir: string, folder: string): string => {
  const root = dataDir.endsWith('\\') ? dataDir : `${dataDir}\\`;
  return folder.toLowerCase().startsWith(root.toLowerCase()) ? folder.slice(root.length) : folder;
};

/** The folder a plugin folder goes in, null while the daemon has not answered. */
export const pluginsFolder = (dataDir: string | null): string | null =>
  dataDir === null ? null : `${dataDir.replace(/\\$/u, '')}\\plugins`;

/** A path cut after each backslash: the screen breaks a long path there, never inside a name. */
export const pathParts = (path: string): readonly string[] => path.split(/(?<=\\)/u);
