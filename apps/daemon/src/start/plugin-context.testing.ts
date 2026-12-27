// The issued context's test world: one plugin `acme` over a real Fastify instance and fake parts, its log lines, jobs, listeners, writes and failures recorded.
import { parseJsonText, type BusFrame } from '@exile-workbench/contracts';
import { createCommandRegistry } from '@exile-workbench/pob';
import type { OpenedPluginStore } from '@exile-workbench/store';
import { createFamilyTable, type LocalModuleHost } from '@exile-workbench/trade';
import type { InProcessSpec, JobSpec, M2Job } from '@exile-workbench/workers';
import { fastify, type FastifyBaseLogger } from 'fastify';
import { pino } from 'pino';
import { z } from 'zod';
import { useZodProvider } from '../http/zod-provider.ts';
import { issuePluginContext, type PluginContextParts } from './plugin-context.ts';

type Line = Readonly<Record<string, unknown>>;

const notUsed = (): never => {
  throw new Error('not used');
};

/** The identity the world's plugin holds; any other but `own` is not its own. */
export const HELD_IDENTITY = 'a-1';

const loggerInto = (lines: Line[]): FastifyBaseLogger =>
  pino(
    { level: 'debug' },
    {
      write: (text: string) => {
        const parsed = parseJsonText(text);
        lines.push(z.record(z.string(), z.unknown()).parse(parsed.ok ? parsed.value : null));
      },
    },
  );

const hostOf = (): LocalModuleHost => ({
  dataDir: 'unused',
  version: '0.1.0',
  now: () => 0,
  setTimer: () => () => undefined,
  log: { info: () => undefined, warn: () => undefined },
  dpapi: { protect: (b) => b, unprotect: (b) => b },
  sessionStore: notUsed,
  sameAsOwnSession: async () => Promise.resolve(false),
  ownTransport: notUsed,
  ownAccount: () => null,
  probeExit: async () => Promise.resolve(null),
  accountOf: async () => Promise.resolve(null),
  accountRefused: () => false,
  bank: { estimate: () => null, statusOf: () => null },
});

/** A plugin's own store that holds nothing: every read empty, every write a no-op. */
export const inertPluginStore = (): OpenedPluginStore => ({
  run: () => ({ changes: 0, lastInsertRowid: 0 }),
  get: () => undefined,
  all: () => [],
  transaction: (fn) => fn(),
  close: () => undefined,
});

/** An in-process job `tick` every minute, whatever the presence. */
export const tickJob = (tick: InProcessSpec['tick']): InProcessSpec => ({
  name: 'tick',
  game: null,
  intervalMs: 60_000,
  ceilingMs: 1000,
  jitter: 0,
  standDownMs: 1000,
  degradedAfterMs: 1000,
  presence: { policy: 'ignore', unknown: 'run' },
  enabled: () => true,
  tick,
});

type Stored = { readonly meta: string[]; archive: number };

const storesOf = (
  stored: Pick<Stored, 'meta'>,
  appended: () => void,
): Pick<PluginContextParts, 'store' | 'pluginStore'> => ({
  store: {
    meta: {
      get: () => ({ ok: true, value: null }),
      put: (key, value) => {
        stored.meta.push(`${key}=${value}`);
      },
    },
    archive: {
      append: async () => {
        appended();
        return Promise.resolve({ ok: true, value: { file: 'f', offset: 0, length: 1 } });
      },
    },
  },
  pluginStore: inertPluginStore(),
});

type Given = Partial<
  Pick<
    PluginContextParts,
    | 'families'
    | 'bank'
    | 'leagues'
    | 'build'
    | 'characters'
    | 'buildSite'
    | 'uniquePrices'
    | 'players'
  >
> & {
  /** What every define answers. Absent = it throws `recorded`. */
  readonly job?: M2Job;
};

export const world = (given: Given = {}) => {
  const lines: Line[] = [];
  const logger = loggerInto(lines);
  const app = useZodProvider(fastify({ loggerInstance: logger }));
  const defined: JobSpec[] = [];
  const listeners: ((frame: BusFrame) => void)[] = [];
  const stored: Stored = { meta: [], archive: 0 };
  const failed: string[] = [];
  const families = createFamilyTable();
  const commands = createCommandRegistry();
  const issued = issuePluginContext({
    families: given.families === null ? null : families,
    bank: given.bank ?? (() => null),
    holds: (identity) => identity === HELD_IDENTITY,
    leagues: given.leagues ?? (() => null),
    ...{ build: given.build ?? (() => null), characters: given.characters ?? (() => []) },
    buildSite: given.buildSite ?? (() => null),
    uniquePrices: given.uniquePrices ?? (() => ({ state: 'off', league: null })),
    players: given.players ?? (() => null),
    commands: () => commands,
    name: 'acme',
    app,
    logger,
    clock: { nowMs: () => 0, monoMs: () => 0, sleep: async () => Promise.resolve() },
    status: {
      fail: (error) => {
        failed.push(error.message);
      },
      off: () => undefined,
    },
    jobs: {
      define: (spec) => {
        defined.push(spec);
        if (given.job === undefined) {
          throw new Error('recorded');
        }
        return given.job;
      },
      state: { get: () => ({ ok: true, value: null }), put: () => undefined },
    },
    bus: {
      publish: () => undefined,
      telemetry: () => undefined,
      subscribe: (onFrame) => {
        listeners.push(onFrame);
        return () => undefined;
      },
    },
    ...storesOf(stored, () => {
      stored.archive += 1;
    }),
    host: hostOf(),
  });
  const named = (msg: string): readonly Line[] => lines.filter((l) => l['msg'] === msg);
  return { app, issued, named, defined, listeners, stored, failed, families, commands };
};
