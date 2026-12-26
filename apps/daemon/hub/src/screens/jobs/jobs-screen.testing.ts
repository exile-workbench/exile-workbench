// Test rig of the Jobs screen (S15a R2, R23, R27): a fake HUB_DEPS that routes, delays and records every request, and the mounted screen. Test code only.
import {
  ApiErrorSchema,
  type BusFrame,
  type JobRunRow,
  type JobsAnswer,
  type JobView,
  type SettingsAnswer,
  type WorkerRow,
} from '@exile-workbench/contracts';
import { mount, type VueWrapper } from '@vue/test-utils';
import { vi } from 'vitest';
import type { z } from 'zod';
import type { HubInit, HubRead } from '../../shell/api.ts';
import { HUB_DEPS, type HubDeps } from '../../shell/deps.ts';
import JobsScreen from './JobsScreen.vue';

export const READ_AT = 1789990060000;

export const worker = (over: Partial<WorkerRow>): WorkerRow => ({
  name: 'ninja-poe2',
  game: 'poe2',
  enabled: true,
  lastTick: null,
  nextTick: null,
  lastOutcome: null,
  consecutiveFailures: 0,
  standDownUntilMs: null,
  degraded: false,
  kind: 'in-process',
  progress: null,
  ...over,
});

const jobs = (): JobsAnswer => ({
  ok: true,
  jobs: [
    { status: worker({}), owner: 'ninja', last: null },
    { status: worker({ name: 'backup', game: null, kind: 'child' }), owner: 'backup', last: null },
    { status: worker({ name: 'bank-background' }), owner: 'bank', last: null },
  ] satisfies JobView[],
});

export const settingsWith = ({ enabled }: { readonly enabled: boolean }): SettingsAnswer => ({
  ok: true,
  sections: [
    {
      name: 'ninja',
      schema: { type: 'object', properties: { enabled: { type: 'boolean' } } },
      value: { enabled },
      restartNeeded: true,
    },
    { name: 'bank', schema: { type: 'object', properties: {} }, value: {}, restartNeeded: true },
  ],
});

export const runPage = (count: number, top: number): JobRunRow[] =>
  Array.from({ length: count }, (_, i) => ({
    id: top - i,
    job: 'backup',
    game: null,
    trigger: 'schedule',
    pid: 1,
    startedAt: READ_AT - 60000,
    endedAt: READ_AT - 30000,
    outcome: 'changed',
    exitCode: 0,
    stoppedBy: null,
    error: null,
    progress: null,
    logTail: '',
  }));

type Call = { readonly method: string; readonly path: string; readonly body: unknown };
type Reply = { readonly status: number; readonly body: unknown };
type Route = (call: Call) => Reply | undefined;

export type Fake = HubDeps & {
  readonly calls: Call[];
  readonly routes: Route[];
  /** Each answer waits for every one of these. */
  readonly waits: ((call: Call) => Promise<void>)[];
  readonly resync: () => void;
  readonly frame: (kind: string) => void;
};

export const conflict = (reason: string): Reply => ({
  status: 409,
  body: { code: 'conflict', message: 'the job refused', details: { job: 'x', reason } },
});

const fallback = (call: Call): Reply => {
  if (call.path === '/jobs') {
    return { status: 200, body: jobs() };
  }
  if (call.path === '/settings') {
    return { status: 200, body: settingsWith({ enabled: true }) };
  }
  if (call.path.startsWith('/settings/')) {
    return { status: 200, body: { ok: true, restartNeeded: true } };
  }
  if (call.path.includes('/runs?')) {
    return { status: 200, body: { ok: true, runs: [] } };
  }
  return {
    status: 202,
    body: call.path.endsWith('/run') ? { ok: true, run: 'started' } : { ok: true },
  };
};

// Each request takes the first route that answers it, else the default answers.
export const fakeDeps = (): Fake => {
  const calls: Call[] = [];
  const routes: Route[] = [];
  const waits: Fake['waits'] = [];
  const resyncs: (() => void)[] = [];
  const handlers: { kind: string; handler: (frame: BusFrame) => void }[] = [];
  return {
    read: async <T>(path: string, schema: z.ZodType<T>, init?: HubInit): Promise<HubRead<T>> => {
      const call = { method: init?.method ?? 'GET', path, body: init?.body };
      calls.push(call);
      const reply = routes.map((r) => r(call)).find((r) => r !== undefined) ?? fallback(call);
      await Promise.all(waits.map(async (wait) => wait(call)));
      if (reply.status >= 400) {
        return Promise.resolve({
          kind: 'refused',
          status: reply.status,
          error: reply.body === null ? null : ApiErrorSchema.parse(reply.body),
        });
      }
      const parsed = schema.safeParse(reply.body);
      return Promise.resolve(
        parsed.success
          ? { kind: 'ok', status: reply.status, value: parsed.data }
          : { kind: 'unparsed', detail: parsed.error.message },
      );
    },
    fetch: async () => Promise.resolve({ kind: 'down', cause: 'not used' }),
    on: (kind, handler) => {
      handlers.push({ kind, handler });
      return () => undefined;
    },
    onResync: (read) => {
      resyncs.push(read);
      return () => undefined;
    },
    calls,
    routes,
    waits,
    resync: () => {
      for (const read of resyncs) {
        read();
      }
    },
    frame: (kind) => {
      for (const h of handlers.filter((x) => x.kind === kind)) {
        h.handler({ type: 'event', seq: 2, at: READ_AT, kind, data: { section: 'ninja' } });
      }
    },
  };
};

export const flush = async (): Promise<void> => {
  await vi.advanceTimersByTimeAsync(0);
};

export const mountWith = async (deps: Fake): Promise<VueWrapper> => {
  const wrapper = mount(JobsScreen, {
    props: { game: 'poe2', query: {} },
    global: { provide: { [HUB_DEPS]: deps } },
    attachTo: document.body,
  });
  await flush();
  return wrapper;
};

/** A job's row by its id. */
export const rowOf = (wrapper: VueWrapper, name: string) => {
  return wrapper.get(`tr#job-${name}`);
};
