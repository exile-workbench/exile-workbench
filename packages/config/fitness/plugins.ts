// S48 R18, R20 (ADR-0013): exactly three files hold a computed import(), one file names the plugins folder, and only the plugins section's own files name its members. Rules over { path, text } files, run on the walk of apps/ and packages/.
import { linesWith, type Finding, type TreeFile } from './local-modules.ts';

/** R18 (amended 19.12.2026): the three plugin loader files, plus the S10 core-bundle loaders of packages/game-data, which predate it. */
const IMPORT_HOSTS = [
  'apps/daemon/src/start/plugins.ts',
  'apps/daemon/hub/src/screens/plugin/plugin-host.ts',
  'apps/overlay/src/plugin-panel/PluginPanelHost.vue',
  'packages/game-data/src/apt/core.ts',
  'packages/game-data/src/ee2/core.ts',
] as const;

/** This rule's own patterns name what they look for. */
const SELF = 'packages/config/fitness/plugins.ts';

/** R18: the one reader of `<dataDir>\plugins\`. */
const FOLDER_OWNER = 'apps/daemon/src/start/plugins.ts';

/** R20: the plugins section's schema, its reader, the crash note, the Hub's Plugins screen and labels, overlay main's plugin routes. */
const SECTION_FILES = [
  'apps/daemon/src/start/plugins.ts',
  'apps/daemon/src/compose-plugins.ts',
  'apps/daemon/src/start/plugins-crash.ts',
  'packages/contracts/src/plugins/settings.ts',
  'apps/daemon/hub/src/launcher/labels.ts',
  'apps/overlay/src/main/ew-plugin-routes.ts',
] as const;
const SECTION_FOLDERS = [
  'apps/daemon/hub/src/screens/plugins/',
  'packages/contracts/snapshots/',
] as const;

// import( whose argument is no string literal: a name, a call or a template; a leading comment is skipped.
const COMPUTED_IMPORT = /\bimport\(\s*(?:\/\*[\s\S]*?\*\/\s*)?(?!['")\s])/gu;
// A path joined with the folder name.
const PLUGINS_FOLDER = /join\([^;\n]*['"]plugins['"]/gu;
// The section's members: `safeStart`, or the section read by key from a settings value.
const SECTION_MEMBER = /\bsafeStart\b|\b[a-z]\w*\[\s*['"]plugins['"]\s*\]/gu;

export const RULES = {
  import: 'a computed import() outside the three plugin hosts',
  folder: 'a file other than start/plugins.ts names the plugins folder',
  section: 'a file outside the allow-list names the plugins settings',
} as const;

const inSection = (path: string): boolean =>
  SECTION_FILES.some((file) => file === path) ||
  SECTION_FOLDERS.some((folder) => path.startsWith(folder));

// A comment line keeps its place but loses its text: prose may name what the rules look for.
const codeOf = (file: TreeFile): TreeFile => ({
  path: file.path,
  text: file.text.replace(/^[ \t]*(?:\/\/|\/\*|\*).*$/gmu, ''),
});

/** R18, R20 over non-test sources. */
export const pluginFindings = (files: readonly TreeFile[]): readonly Finding[] =>
  files
    .filter((file) => file.path !== SELF)
    .map(codeOf)
    .flatMap((file) => [
      ...(IMPORT_HOSTS.some((host) => host === file.path)
        ? []
        : linesWith(file, RULES.import, COMPUTED_IMPORT)),
      ...(file.path === FOLDER_OWNER ? [] : linesWith(file, RULES.folder, PLUGINS_FOLDER)),
      ...(inSection(file.path) ? [] : linesWith(file, RULES.section, SECTION_MEMBER)),
    ]);
