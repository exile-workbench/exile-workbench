// Worker switches (S15a R27, D-S15a-10): a job row's on/off switch from its owner module's settings section, the note of why the job does not follow it yet, and the body a press writes. Pure: no Vue.
import type { Game, JsonObject, SettingsSection, WorkerRow } from '@exile-workbench/contracts';

export type JobSwitchState = { readonly on: boolean; readonly pending: boolean };

const isObject = (value: unknown): value is JsonObject =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

type SwitchKey = 'enabled' | 'poe1Enabled';

// Jobs their module never turns off, though its section has a switch: the stash prune holds its rule for what is stored
// with the watch on or off (S29). `compose-job-switches.test.ts` fails when a worker belongs here or no longer does.
const ALWAYS_ON: readonly string[] = ['stash-prune-poe1'] as const;

// The section's schema declares that top-level boolean.
const hasBoolean = (schema: JsonObject | null, key: SwitchKey): boolean => {
  const properties = schema?.['properties'];
  const member = isObject(properties) ? properties[key] : undefined;
  return isObject(member) && member['type'] === 'boolean';
};

/** The member that turns the row's job on: a PoE1 job's own `poe1Enabled` where the section has one (S28 R8), else `enabled`. */
const switchKeyOf = (section: SettingsSection, row: WorkerRow): SwitchKey | null => {
  if (ALWAYS_ON.includes(row.name)) {
    return null;
  }
  if (row.game === 'poe1' && hasBoolean(section.schema, 'poe1Enabled')) {
    return 'poe1Enabled';
  }
  return hasBoolean(section.schema, 'enabled') ? 'enabled' : null;
};

/** The row's switch: none unless a boolean of the section turns its job on and the value is an object. `pending` = the stored state is not yet the running one. */
export const switchOf = (
  section: SettingsSection | undefined,
  row: WorkerRow,
): JobSwitchState | null => {
  const key = section === undefined ? null : switchKeyOf(section, row);
  if (section === undefined || key === null || !isObject(section.value)) {
    return null;
  }
  const stored = section.value[key];
  const on = typeof stored === 'boolean' ? stored : row.enabled;
  return { on, pending: on !== row.enabled };
};

// Jobs that turn on with no league set (the same test keeps this list true).
const LEAGUE_FREE: readonly string[] = [
  ...['ninja-poe2', 'ninja-poe1', 'backup', 'backup-poe1'],
  ...['shop-watch-poe2', 'shop-watch-poe1'],
] as const;
const LEAGUE_KEYS = {
  poe1: { key: 'poe1League', text: 'no PoE1 league is set' },
  poe2: { key: 'poe2League', text: 'no PoE2 league is set' },
} as const satisfies Readonly<Record<Game, object>>;

const missingLeague = (row: WorkerRow, trade: SettingsSection | undefined): string | null => {
  if (row.game === null || LEAGUE_FREE.includes(row.name) || !isObject(trade?.value)) {
    return null;
  }
  const { key, text } = LEAGUE_KEYS[row.game];
  const league = trade.value[key];
  return typeof league === 'string' && league !== '' ? null : text;
};

/** Why the job does not follow its switch yet: a league its game lacks (no restart helps), else the restart; null when it does. */
export const switchNote = (
  state: JobSwitchState,
  row: WorkerRow,
  trade: SettingsSection | undefined,
): string | null => {
  if (!state.pending) {
    return null;
  }
  return (state.on ? missingLeague(row, trade) : null) ?? 'applies after the daemon restarts';
};

/** The PUT body: every stored member as is, the one that turns the row's job on set. */
export const switchBody = (
  section: SettingsSection,
  row: WorkerRow,
  next: { readonly on: boolean },
): JsonObject => ({
  ...(isObject(section.value) ? section.value : {}),
  [switchKeyOf(section, row) ?? 'enabled']: next.on,
});
