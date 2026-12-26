// The daemon's view of itself (S1 R18, S7 R7): what GET /status reads per request, from memory only. The store's health is measured off the request path.
import type { Status, StoreHealth } from '@exile-workbench/contracts';
import type { Clock } from './adapters/clock.ts';
import type { DaemonView } from './define-module.ts';
import type { RegistryRow } from './modules.ts';

/** S5's store as the status part sees it: `health()` measures, so only `refresh` calls it. */
export type StoreHealthSource = { readonly health: () => StoreHealth };

export type StorePart = {
  /** Measures once, off the request path; a throw leaves the part null and reaches the caller. */
  readonly refresh: () => void;
  /** The last measure: no store call. */
  readonly read: () => Status['store'];
};

/** A null source reads null. */
export const createStorePart = (source: StoreHealthSource | null): StorePart => {
  let last: Status['store'] = null;
  return {
    refresh: () => {
      last = null;
      if (source !== null) {
        last = source.health();
      }
    },
    read: () => last,
  };
};

/** S1 Status.store: S5's health() (memory only) re-read at the /status poll cadence (S5 R21 table). */
const STORE_REFRESH_MS = 5000;

type StoreRefreshDeps = {
  readonly source: StoreHealthSource;
  readonly setTimer: Clock['setTimer'];
  /** A failed measure is logged and leaves the part null; the timer goes on. */
  readonly log: { readonly error: (fields: { readonly err: Error }, message: string) => void };
};

/** The store part measured now and every STORE_REFRESH_MS off the request path, until `stop`. */
export const keepStoreFresh = (
  deps: StoreRefreshDeps,
): { readonly part: StorePart; readonly stop: () => Promise<void> } => {
  const part = createStorePart(deps.source);
  const timer = { cancel: (): void => undefined, stopped: false };
  const tick = (): void => {
    try {
      part.refresh();
    } catch (error) {
      const err = error instanceof Error ? error : new Error(String(error));
      deps.log.error({ err }, 'store health did not read');
    }
    if (!timer.stopped) {
      timer.cancel = deps.setTimer(STORE_REFRESH_MS, tick);
    }
  };
  tick();
  return {
    part,
    stop: async () => {
      timer.stopped = true;
      timer.cancel();
      return Promise.resolve();
    },
  };
};

export type DaemonViewDeps = {
  readonly build: { readonly version: string; readonly revision: string };
  readonly clock: Pick<Clock, 'monoMs'>;
  readonly startedMono: number;
  /** Changed by the start: the bound port, ready once listening. */
  readonly state: { readonly port: number; readonly ready: boolean };
  readonly rows: readonly RegistryRow[];
  readonly store: StorePart;
  /** S25 R6, R11: the PoE1 store's part, null when its open failed; absent = a PoE2-only view (the member left out). */
  readonly storePoe1?: StorePart | null;

  /** S48 R11: the plugins' counts; absent = a view without them (the member left out). */
  readonly pluginCounts?: (() => NonNullable<DaemonView['plugins']>) | undefined;
};

export const createDaemonView =
  (deps: DaemonViewDeps): (() => DaemonView) =>
  () => ({
    version: deps.build.version,
    revision: deps.build.revision,
    port: deps.state.port,
    uptimeMs: Math.round(deps.clock.monoMs() - deps.startedMono),
    ready: deps.state.ready,
    store: deps.store.read(),
    ...(deps.storePoe1 === undefined ? {} : { storePoe1: deps.storePoe1?.read() ?? null }),
    ...(deps.pluginCounts === undefined ? {} : { plugins: deps.pluginCounts() }),
    modules: deps.rows.map((row) => ({ ...row })),
  });

/** The stores' health parts on their refresh timers (S25 R6: PoE1's null when it did not open), each stop handed to `onStop`. */
export const keepHealthParts = (
  sources: { readonly store: StoreHealthSource; readonly poe1: StoreHealthSource | null },
  deps: Omit<StoreRefreshDeps, 'source'>,
  onStop: (closer: { readonly what: string; readonly close: () => Promise<void> }) => void,
): Pick<DaemonViewDeps, 'store' | 'storePoe1'> => {
  const store = keepStoreFresh({ ...deps, source: sources.store });
  onStop({ what: 'store health refresh', close: store.stop });
  const poe1 = sources.poe1 === null ? null : keepStoreFresh({ ...deps, source: sources.poe1 });
  if (poe1 !== null) {
    onStop({ what: 'store poe1 health refresh', close: poe1.stop });
  }
  return { store: store.part, storePoe1: poe1?.part ?? null };
};
