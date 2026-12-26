// A plugin's row and stops (S48 R10, R11, R22, S27 R6): the row's state owner, `/status.plugins` counts, one GET /v1/plugins row, and the bounded stops.
import type { PluginManifest, PluginRow } from '@exile-workbench/contracts/plugins';
import type { Clock } from '../adapters/clock.ts';
import type { Step } from './attempt.ts';
import { CLOSER_BOUND_MS } from './close-stack.ts';
import type { ReadyModule } from './plugin-transports.ts';

/** R10: each plugin's stop. */
const PLUGIN_STOP_BOUND_MS = 10_000;

/** One plugin's row state: the load sets it, the register step and the context's `status` move it. */
export type PluginRowState = {
  readonly state: () => PluginRow['state'];
  readonly error: () => string | null;
  readonly fail: (error: string) => void;
  readonly off: (reason: string) => void;
  /** R22: the context's write count, read by the row. */
  readonly countWrites: (read: () => number) => void;
  readonly writes: () => number;
};

export const rowState = (state: PluginRow['state'], error: string | null): PluginRowState => {
  const row = { state, error, writes: (): number => 0 };
  return {
    state: () => row.state,
    error: () => row.error,
    fail: (reason) => {
      row.state = 'failed';
      row.error = reason;
    },
    off: (reason) => {
      row.state = 'off';
      row.error = reason;
    },
    countWrites: (read) => {
      row.writes = read;
    },
    writes: () => row.writes(),
  };
};

/** A loaded plugin's first row: ready, or failed naming the load step's rule (none for no outcome). */
export const loadedRow = (outcome: Step<unknown> | null | undefined): PluginRowState => {
  if (outcome?.ok === true) {
    return rowState('ready', null);
  }
  return rowState('failed', outcome?.ok === false ? outcome.error.rule : null);
};

/** What a row reads of a plugin. */
export type RowSource = {
  readonly name: string;
  readonly found: { readonly manifest: PluginManifest | null };
  readonly row: PluginRowState;
  readonly notice: string | null;
  readonly dataDir: string;
  readonly parts: ReadyModule | null;
};

/** R11: `/status.plugins`, counts only. */
export const pluginCounts = (
  entries: readonly RowSource[],
): {
  readonly ready: number;
  readonly failed: number;
  readonly off: number;
  readonly identities: number;
} => ({
  ready: entries.filter((e) => e.row.state() === 'ready').length,
  failed: entries.filter((e) => e.row.state() === 'failed').length,
  off: entries.filter((e) => e.row.state() === 'off').length,
  identities: entries.reduce((sum, e) => sum + (e.parts?.transports.length ?? 0), 0),
});

/** R11, R33: one plugin's row for GET /v1/plugins. */
export const pluginRowOf = (
  entry: RowSource,
  page: string | null = null,
  slots?: PluginRow['slots'],
): PluginRow => {
  const { manifest } = entry.found;
  const hub = manifest?.hub;
  const overlay = manifest?.overlay;
  return {
    name: entry.name,
    version: manifest?.version ?? null,
    api: manifest?.api ?? null,
    state: entry.row.state(),
    error: entry.row.error(),
    notice: entry.notice,
    hub: hub === undefined ? null : { title: hub.title, section: hub.section, page },
    overlay: overlay === undefined ? null : { title: overlay.title, games: overlay.games },
    dataDir: entry.dataDir,
    writes: entry.row.writes(),
    ...(slots === undefined ? {} : { slots }),
  };
};

/** S7 R8, R10: a closer's bound, every stop's own bound plus one closer bound. */
export const pluginStopBoundMs = (stops: number): number =>
  PLUGIN_STOP_BOUND_MS * stops + CLOSER_BOUND_MS;

type StopLog = {
  readonly warn: (fields: Readonly<Record<string, unknown>>, line: string) => void;
};

/** R10: the stop's answer, or why the close goes on without it. */
export const boundedStop = async (
  stop: () => Promise<void>,
  clock: Pick<Clock, 'setTimer'>,
): Promise<'stopped' | 'threw' | 'overran'> => {
  const over = Promise.withResolvers<'overran'>();
  const cancel = clock.setTimer(PLUGIN_STOP_BOUND_MS, () => {
    over.resolve('overran');
  });
  const run = async (): Promise<void> => stop();
  const stopped = run().then(
    () => 'stopped' as const,
    () => 'threw' as const,
  );
  const outcome = await Promise.race([stopped, over.promise]);
  cancel();
  return outcome;
};

/** S27 R6: each ready plugin's transport parts stopped once, in reverse load order, 10000 ms each. */
export const stopPluginTransports = async (
  loaded: { readonly ready: readonly ReadyModule[]; readonly endReads: () => void },
  deps: { readonly clock: Pick<Clock, 'setTimer'>; readonly log: StopLog },
): Promise<void> => {
  loaded.endReads();
  for (const parts of loaded.ready.toReversed()) {
    const outcome = await boundedStop(parts.stop, deps.clock);
    if (outcome !== 'stopped') {
      deps.log.warn({ plugin: parts.name, outcome }, 'plugin.transports-stop-failed');
    }
  }
};
