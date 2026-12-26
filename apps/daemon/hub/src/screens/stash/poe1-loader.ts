// What the Stash and Snapshots loaders share (S31 R5, R7): one loader's memory with its listeners, and the PoE1 league of /status, no vue.
import { LeagueIdSchema, StatusSchema, type LeagueId } from '@exile-workbench/contracts';
import { leagueOfGame } from '../../header-league.ts';
import type { HubRead, hubRead } from '../../shell/api.ts';
import { stashWatchOff } from './stash-view.ts';

export type LoaderDeps = {
  readonly read: typeof hubRead;
  readonly readErrorText: (r: HubRead<unknown>) => string;
};

export type Memory<Mem> = {
  readonly get: () => Mem;
  /** Merges the patch and tells the listeners. */
  readonly put: (patch: Partial<Mem>) => void;
  readonly onChange: (listener: () => void) => () => void;
  readonly dropListeners: () => void;
};

/** One loader's memory: no module-level state (the spec's runtime lifecycle). */
export const createMemory = <Mem extends object>(initial: Mem): Memory<Mem> => {
  let mem = initial;
  const listeners = new Set<() => void>();
  return {
    get: () => mem,
    put: (patch) => {
      mem = { ...mem, ...patch };
      for (const listener of listeners) {
        listener();
      }
    },
    onChange: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    dropListeners: () => {
      listeners.clear();
    },
  };
};

/** A read's outcome: its value, or the failed read's banner sentence. */
export type Step<T> =
  { readonly ok: true; readonly value: T } | { readonly ok: false; readonly text: string };

/** The PoE1 league, null when none is set, and whether stash-watch runs. */
export type LeagueStep = { readonly league: Step<LeagueId | null>; readonly off: boolean | null };

export const readPoe1League = async ({ read, readErrorText }: LoaderDeps): Promise<LeagueStep> => {
  const r = await read('/status', StatusSchema);
  if (r.kind !== 'ok') {
    return { league: { ok: false, text: readErrorText(r) }, off: null };
  }
  const off = stashWatchOff(r.value);
  const name = leagueOfGame('poe1', r.value.config);
  if (name === '') {
    return { league: { ok: true, value: null }, off };
  }
  const league = LeagueIdSchema.safeParse(name);
  return league.success
    ? { league: { ok: true, value: league.data }, off }
    : { league: { ok: false, text: `the PoE1 league "${name}" is not a league name` }, off };
};
