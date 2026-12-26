// The plugin step (S48 D-S48-8, D-S48-11, R4-R6, R10): after the built-in modules and before bind, each loaded plugin's dependsOn, migrations and register on its own, the register bounded at 10000 ms; one failure fails that plugin only.
import type { Result } from '@exile-workbench/contracts';
import type { OpenedPluginStore, PluginStore, StoreError } from '@exile-workbench/store';
import type { Clock } from '../adapters/clock.ts';
import type { IssuedContext } from './plugin-context.ts';
import { boundedStop } from './plugin-rows.ts';
import type { PluginEntry } from './plugins.ts';

/** D-S48-11: one plugin's register. */
const REGISTER_BOUND_MS = 10_000;

type Log = { readonly warn: (fields: Readonly<Record<string, unknown>>, line: string) => void };

export type RegisterDeps = {
  readonly entries: readonly PluginEntry[];
  /** The built-in modules' rows as the registry left them. */
  readonly moduleRows: readonly { readonly name: string; readonly state: string }[];
  readonly openStore: (entry: PluginEntry) => Promise<Result<OpenedPluginStore, StoreError>>;
  readonly contextFor: (entry: PluginEntry, pluginStore: PluginStore) => IssuedContext;
  /** The raw `plugin.<name>` settings section, undefined with none (R8). */
  readonly settingsFor: (name: string) => unknown;
  readonly clock: Pick<Clock, 'monoMs' | 'setTimer'>;
  readonly log: Log;
};

/** One registered plugin's close: its own stop, then its store. */
export type PluginStop = { readonly name: string; readonly stop: () => Promise<void> };

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

// The first rule wins: a context refusal (R23, R24) stands over the register's throw it causes.
const fail = (entry: PluginEntry, error: string): void => {
  if (entry.row.state() !== 'failed') {
    entry.row.fail(error);
  }
};

type Answer =
  | { readonly kind: 'answer'; readonly value: unknown }
  | { readonly kind: 'threw'; readonly error: string }
  | { readonly kind: 'overran' };

// D-S48-11: the register's answer within the bound; a later one is caught and logged, never reaching the process hooks.
const bounded = async (
  run: Promise<unknown>,
  deps: RegisterDeps,
  name: string,
): Promise<Answer> => {
  const over = Promise.withResolvers<Answer>();
  const cancel = deps.clock.setTimer(REGISTER_BOUND_MS, () => {
    over.resolve({ kind: 'overran' });
  });
  const settled = run.then(
    (value): Answer => ({ kind: 'answer', value }),
    (error: unknown): Answer => ({ kind: 'threw', error: messageOf(error) }),
  );
  const answer = await Promise.race([settled, over.promise]);
  cancel();
  if (answer.kind === 'overran') {
    settled.then(
      (late) => {
        deps.log.warn({ plugin: name, late: late.kind }, 'plugin.register-late');
      },
      () => undefined,
    );
  }
  return answer;
};

// R6, D-S48-2: a plugin provides no peer and hands back no job registry; its stop is kept.
const judgeAnswer = (
  value: unknown,
): { readonly problem: string | null; readonly stop: (() => Promise<void>) | null } => {
  if (typeof value !== 'object' || value === null) {
    return {
      problem: value === undefined ? null : 'register: answer is not an object',
      stop: null,
    };
  }
  const stop: unknown = Reflect.get(value, 'stop');
  const own =
    typeof stop === 'function'
      ? async (): Promise<void> => {
          await Reflect.apply(stop, value, []);
        }
      : null;
  if (Reflect.get(value, 'provides') !== undefined) {
    return { problem: 'plugins provide no peers in API 1', stop: own };
  }
  if (Reflect.get(value, 'jobs') !== undefined) {
    return { problem: 'plugins hand back no job registry', stop: own };
  }
  return { problem: null, stop: own };
};

const dependencyProblem = (entry: PluginEntry, deps: RegisterDeps): string | null => {
  const missing = entry.plugin?.dependsOn.find(
    (name) => deps.moduleRows.find((row) => row.name === name)?.state !== 'ready',
  );
  return missing === undefined ? null : `depends on ${missing}`;
};

const registerOne = async (entry: PluginEntry, deps: RegisterDeps): Promise<PluginStop | null> => {
  const start = entry.plugin?.start ?? null;
  if (start === null) {
    return null;
  }
  const dependency = dependencyProblem(entry, deps);
  if (dependency !== null) {
    fail(entry, dependency);
    return null;
  }
  const store = await deps.openStore(entry);
  if (!store.ok) {
    fail(entry, `migrations: ${store.error.code}`);
    return null;
  }
  const issued = deps.contextFor(entry, store.value);
  try {
    return await afterIssued(entry, deps, { issued, store: store.value, start });
  } catch (error) {
    // R25: a plugin the loader's own step fails keeps no live context, so a grant it queued is withdrawn.
    issued.switchOff();
    throw error;
  }
};

type Issued = {
  readonly issued: IssuedContext;
  readonly store: OpenedPluginStore;
  readonly start: NonNullable<NonNullable<PluginEntry['plugin']>['start']>;
};

const afterIssued = async (
  entry: PluginEntry,
  deps: RegisterDeps,
  { issued, store: opened, start }: Issued,
): Promise<PluginStop> => {
  const store = { value: opened };
  entry.row.countWrites(issued.writes);
  const run = (async () => start(issued.ctx, deps.settingsFor(entry.name) ?? {}))();
  const answer = await bounded(run, deps, entry.name);
  issued.endWindow();
  const closeStore = (): void => {
    store.value.close();
  };
  const storeOnly = {
    name: entry.name,
    stop: async () => {
      closeStore();
      return Promise.resolve();
    },
  };
  if (answer.kind === 'overran') {
    issued.switchOff();
    fail(entry, `register: no answer in ${String(REGISTER_BOUND_MS)} ms`);
    return storeOnly;
  }
  if (answer.kind === 'threw') {
    issued.switchOff();
    fail(entry, `register: ${answer.error}`);
    return storeOnly;
  }
  const judged = judgeAnswer(answer.value);
  if (judged.problem !== null) {
    issued.switchOff();
    fail(entry, judged.problem);
  }
  return {
    name: entry.name,
    stop: async () => {
      try {
        await judged.stop?.();
      } finally {
        closeStore();
      }
    },
  };
};

/** D-S48-8: every loaded plugin in load order; the start goes on whatever one of them does. Answers the stops in load order. */
export const registerPlugins = async (deps: RegisterDeps): Promise<readonly PluginStop[]> => {
  const stops: PluginStop[] = [];
  for (const entry of deps.entries.filter((e) => e.row.state() === 'ready')) {
    try {
      const stop = await registerOne(entry, deps);
      if (stop !== null) {
        stops.push(stop);
      }
    } catch (error) {
      fail(entry, `register: ${messageOf(error)}`);
    }
    if (entry.row.state() === 'failed') {
      deps.log.warn({ plugin: entry.name, rule: entry.row.error() }, 'plugin.failed');
    }
  }
  return stops;
};

/** R10: each plugin's stop once, in reverse load order, 10000 ms each; a throw or an overrun logged and passed. */
export const stopPlugins = async (
  stops: readonly PluginStop[],
  deps: Pick<RegisterDeps, 'clock' | 'log'>,
): Promise<void> => {
  for (const { name, stop } of stops.toReversed()) {
    const outcome = await boundedStop(stop, deps.clock);
    if (outcome !== 'stopped') {
      deps.log.warn({ plugin: name, outcome }, 'plugin.stop-failed');
    }
  }
};
