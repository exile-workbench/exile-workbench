// Test kit of S31's Hub tests: a status literal per test and a HUB_DEPS fake over one answering function, every path recorded, the bus and the resync driven by hand. Test code only.
import type { BusFrame, JsonObject, Status } from '@exile-workbench/contracts';
import { ref } from 'vue';
import type { z } from 'zod';
import type { HubInit, HubRead } from './shell/api.ts';
import type { BusClient } from './shell/bus.ts';
import type { HubDeps } from './shell/deps.ts';

const NOT_RUN = {
  lastTick: null,
  nextTick: null,
  lastOutcome: null,
  consecutiveFailures: 0,
  standDownUntilMs: null,
  degraded: false,
  kind: 'in-process',
  progress: null,
} as const;

/** A status with both leagues and the named workers on. */
export const statusOf = (o: {
  readonly poe1League?: string;
  readonly poe2League?: string;
  readonly workers?: readonly string[];
  readonly budget?: Status['budget'];
}): Status => ({
  ok: true,
  version: '0.1.0',
  revision: '1638d16',
  protocol: 1,
  uptimeMs: 360_000,
  ready: true,
  config: {
    port: 17860,
    ...(o.poe1League === undefined ? {} : { poe1League: o.poe1League }),
    poe2League: o.poe2League ?? 'Standard',
    accountName: '',
  },
  session: true,
  store: null,
  modules: [],
  workers: (o.workers ?? []).map((name) => ({
    ...NOT_RUN,
    name,
    game: 'poe1' as const,
    enabled: true,
  })),
  ninja: null,
  liquidity: null,
  budget: o.budget ?? null,
  paused: null,
  game: { running: null, reportedAtMs: null },
  contracts: { violations: {} },
});

/** The page's bus, live and silent, for a mounted App. */
export const fakeBus = (): BusClient => ({
  start: () => undefined,
  stop: () => undefined,
  visibility: () => undefined,
  on: () => () => undefined,
  onResync: () => () => undefined,
  state: ref('live'),
});

/** What the fake daemon answers one request: a body, a refusal, or down. */
export type Reply =
  | { readonly kind: 'ok'; readonly body: unknown }
  | Exclude<HubRead<never>, { readonly kind: 'ok' }>;

export const ok = (body: unknown): Reply => ({ kind: 'ok', body });

export type FakeDaemon = {
  readonly deps: HubDeps;
  /** Each request in order, a write with its method first. */
  readonly paths: string[];
  readonly emit: (kind: string, data: JsonObject) => void;
  readonly resync: () => void;
};

export const fakeDaemon = (
  answer: (path: string, init: HubInit) => Reply | Promise<Reply>,
): FakeDaemon => {
  const paths: string[] = [];
  const handlers = new Map<string, ((frame: BusFrame) => void)[]>();
  const resyncs: (() => void)[] = [];
  const deps: HubDeps = {
    read: async <T>(
      path: string,
      schema: z.ZodType<T>,
      init: HubInit = {},
    ): Promise<HubRead<T>> => {
      paths.push(init.method === undefined ? path : `${init.method} ${path}`);
      const reply = await answer(path, init);
      if (reply.kind !== 'ok') {
        return reply;
      }
      const parsed = schema.safeParse(reply.body);
      return parsed.success
        ? { kind: 'ok', status: 200, value: parsed.data }
        : { kind: 'unparsed', detail: parsed.error.message };
    },
    fetch: async () => Promise.resolve({ kind: 'down', cause: 'not used' }),
    on: (kind, handler) => {
      handlers.set(kind, [...(handlers.get(kind) ?? []), handler]);
      return () => {
        handlers.set(
          kind,
          (handlers.get(kind) ?? []).filter((h) => h !== handler),
        );
      };
    },
    onResync: (read) => {
      resyncs.push(read);
      return () => undefined;
    },
  };
  return {
    deps,
    paths,
    emit: (kind, data) => {
      for (const handler of handlers.get(kind) ?? []) {
        handler({ type: 'event', seq: 1, at: 0, kind, data });
      }
    },
    resync: () => {
      for (const read of resyncs) {
        read();
      }
    },
  };
};
