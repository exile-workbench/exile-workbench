// The HostConfig adapter apt/0003 hands APT main (S6 R12) and the profile this process runs (S24 R2, R4): under poe2 EE2's
// renderer sends its HostConfig and APT main reads it as PoE2's; under poe1 APT's own renderer's config passes unchanged.
import { join } from 'node:path';

/** The game profile one overlay process runs (S24 R21): fixed once, before ready, by the start's choice. */
export type GameProfile = 'poe1' | 'poe2';

/**
 * The profile APT main runs under, poe2 until the start's choice fixes it (mount.ts afterLock). A live binding, read at
 * each use: apt/0003 reads it by this name (copyModsKey), and that patch is not S24's to change.
 */
// lift-verified 2026-11-29 no-restricted-syntax "Module-level let" fires without it
// eslint-disable-next-line no-restricted-syntax, @typescript-eslint/naming-convention -- the one profile slot of the process, written once by the start's choice before ready; apt/0003 imports it by this name
export let EW_PROFILE: GameProfile = 'poe2';

/** The profile this process runs, read at each call (staticRoot, presence, the host config). */
export const currentProfile = (): GameProfile => EW_PROFILE;

/** The start's choice (S24 R21), before ready. */
export const fixProfile = (profile: GameProfile): void => {
  EW_PROFILE = profile;
};

/** Each game's window name, the default windowTitle: APT's (`apt: renderer/src/web/Config.ts:159`) and EE2's (EE2_DEFAULTS). */
export const GAME_WINDOW_NAMES = {
  poe1: 'Path of Exile',
  poe2: 'Path of Exile 2',
} as const satisfies Readonly<Record<GameProfile, string>>;

/**
 * The title the host attaches to: a windowTitle the user changed from the default wins; else the game window's full
 * title seen at start (a release may add a suffix); else the setting as before. The host reads it once (GameWindow.attach).
 */
const attachTitle = (
  configured: unknown,
  profile: GameProfile,
  seen: string | null,
): { readonly title: string; readonly own: boolean } => {
  const setting = typeof configured === 'string' && configured !== '' ? configured : undefined;
  if (setting !== undefined && setting !== GAME_WINDOW_NAMES[profile]) {
    return { title: setting, own: true };
  }
  return { title: seen ?? GAME_WINDOW_NAMES[profile], own: false };
};

/**
 * The title the host attaches to for this config under the current profile, and whether it is the user's own setting
 * (S24 R19b: the restart for a renamed window never overrides it).
 */
export const hostAttach = (
  aptConfig: Readonly<Record<string, unknown>>,
  seenTitle: string | null,
): { readonly title: string; readonly own: boolean } =>
  attachTitle(aptConfig['windowTitle'], currentProfile(), seenTitle);

/** One shortcut entry, carried as the renderer sent it: APT and EE2 share `ShortcutAction` (S6 Q1). */
type ShortcutAction = Readonly<Record<string, unknown>>;

/** EE2's `HostConfig` (`vendor/ee2/ipc/types.ts`): what APT main reads under the PoE2 profile. */
export type HostConfig = {
  readonly shortcuts: readonly ShortcutAction[];
  readonly restoreClipboard: boolean;
  readonly clientLog: string;
  readonly gameConfig: string;
  readonly stashScroll: boolean;
  readonly overlayKey: string;
  readonly logKeys: boolean;
  readonly windowTitle: string;
  readonly language: string;
  readonly readClientLog: boolean;
  readonly libraryAlpha: boolean;
  readonly libraryOutputPath: string | null;
  readonly initialDelay: number;
  readonly hideOverlayOnBlur: boolean;
};

/** What arrives on `CLIENT->MAIN::update-host-config`: APT's members, EE2's when the renderer has them, anything else. */
type AptHostConfig = Readonly<Record<string, unknown>>;

/** The folders the PoE2 paths are built from (Electron's `app.getPath`). */
type HostDirs = { readonly documents: string };

/** EE2's defaults for the members APT's config has none of (`vendor/ee2/renderer/src/web/Config.ts` defaultConfig, `price-check/PriceCheckWindow.vue` initialDelay, `library/WidgetLibrary.vue`). */
const EE2_DEFAULTS = {
  restoreClipboard: false,
  stashScroll: true,
  overlayKey: 'Shift + Space',
  logKeys: false,
  windowTitle: GAME_WINDOW_NAMES.poe2,
  language: 'en',
  readClientLog: false,
  libraryAlpha: false,
  libraryOutputPath: null,
  initialDelay: 48,
  hideOverlayOnBlur: false,
} as const;

/** EE2's default PoE2 client log (`vendor/ee2/main/src/host-files/GameLogWatcher.ts`). */
const POE2_CLIENT_LOG =
  'C:\\Program Files (x86)\\Grinding Gear Games\\Path of Exile 2\\logs\\Client.txt';

const text = (value: unknown): string | undefined =>
  typeof value === 'string' && value !== '' ? value : undefined;
const flag = (value: unknown): boolean | undefined =>
  typeof value === 'boolean' ? value : undefined;
const count = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) ? value : undefined;

/** EE2's members from main's config, EE2's defaults where it has none, APT-only members dropped, PoE2's paths filled (APT guesses PoE1's on null). */
const ee2HostConfig = (
  aptConfig: AptHostConfig,
  dirs: HostDirs,
  seenTitle: string | null,
): HostConfig => {
  const shortcuts = aptConfig['shortcuts'];
  return {
    shortcuts: Array.isArray(shortcuts)
      ? shortcuts.filter((s): s is ShortcutAction => typeof s === 'object' && s !== null)
      : [],
    restoreClipboard: flag(aptConfig['restoreClipboard']) ?? EE2_DEFAULTS.restoreClipboard,
    clientLog: text(aptConfig['clientLog']) ?? POE2_CLIENT_LOG,
    gameConfig:
      text(aptConfig['gameConfig']) ??
      join(dirs.documents, 'My Games', 'Path of Exile 2', 'poe2_production_Config.ini'),
    stashScroll: flag(aptConfig['stashScroll']) ?? EE2_DEFAULTS.stashScroll,
    overlayKey: text(aptConfig['overlayKey']) ?? EE2_DEFAULTS.overlayKey,
    logKeys: flag(aptConfig['logKeys']) ?? EE2_DEFAULTS.logKeys,
    windowTitle: attachTitle(aptConfig['windowTitle'], 'poe2', seenTitle).title,
    language: text(aptConfig['language']) ?? EE2_DEFAULTS.language,
    readClientLog: flag(aptConfig['readClientLog']) ?? EE2_DEFAULTS.readClientLog,
    libraryAlpha: flag(aptConfig['libraryAlpha']) ?? EE2_DEFAULTS.libraryAlpha,
    libraryOutputPath: text(aptConfig['libraryOutputPath']) ?? EE2_DEFAULTS.libraryOutputPath,
    initialDelay: count(aptConfig['initialDelay']) ?? EE2_DEFAULTS.initialDelay,
    hideOverlayOnBlur: flag(aptConfig['hideOverlayOnBlur']) ?? EE2_DEFAULTS.hideOverlayOnBlur,
  };
};

/** APT's own config unchanged, the same object, unless the PoE1 window seen at start carries another title. */
const aptPoe1Config = (aptConfig: AptHostConfig, seenTitle: string | null): AptHostConfig => {
  const { title } = attachTitle(aptConfig['windowTitle'], 'poe1', seenTitle);
  // APT's own config with no windowTitle attaches by APT's default: passed as it is.
  return title === (aptConfig['windowTitle'] ?? GAME_WINDOW_NAMES.poe1)
    ? aptConfig
    : { ...aptConfig, windowTitle: title };
};

/**
 * What apt/0003 hands APT's Shortcuts, overlay window and log watcher: under poe2 EE2's members mapped as above, under
 * poe1 APT's own renderer's config unchanged (S24 R4). The one signature keeps apt/0003's call and its typed tests as they
 * are; the poe1 value is APT's own HostConfig, which APT main reads by its own type. `seenTitle` is the full title of the
 * game window the start's process list showed (mount's gameWindowTitle), null when none ran.
 */
export function buildHostConfig(
  aptConfig: AptHostConfig,
  dirs: HostDirs,
  seenTitle?: string | null,
): HostConfig;
export function buildHostConfig(
  aptConfig: AptHostConfig,
  dirs: HostDirs,
  seenTitle: string | null = null,
): HostConfig | AptHostConfig {
  return currentProfile() === 'poe1'
    ? aptPoe1Config(aptConfig, seenTitle)
    : ee2HostConfig(aptConfig, dirs, seenTitle);
}

/** The advanced-copy key: APT forces Ctrl for PoE1 3.29, PoE2 holds the configured key as EE2 does (S6 R12, AC32). */
export const copyModsKey = (opts: { configured: string; profile: GameProfile }): string =>
  opts.profile === 'poe2' ? opts.configured : 'Ctrl';

/** The static root main serves, read at each request: EE2's build in `main/dist/poe2/`, APT's in `main/dist/poe1/` (S24 R2). */
export const staticRoot = (mainDir: string): string => join(mainDir, currentProfile());
