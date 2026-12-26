// The Economy screen's test world: its answers, a fake HUB_DEPS that replays them, and the mount.
import { LeagueIdSchema, type EconomyAnswer, type EconomyRow } from '@exile-workbench/contracts';
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { vi } from 'vitest';
import type { z } from 'zod';
import type { HubRead } from '../../shell/api.ts';
import { HUB_DEPS, type HubDeps } from '../../shell/deps.ts';
import EconomyScreen from './EconomyScreen.vue';

export const T0 = 1_800_000_000_000;
const LEAGUE = 'Rise of the Abyssal';

export const line = (i: number): EconomyRow => ({
  category: 'Currency',
  name: `Line ${String(i)}`,
  variant: null,
  chaos: 1000 - i,
  last7Pct: null,
  series: [],
  thin: false,
});

export const ready = (rows: readonly EconomyRow[], matched = rows.length): EconomyAnswer => ({
  ok: true,
  league: LeagueIdSchema.parse(LEAGUE),
  state: 'ready',
  pass: { id: 7, ts: T0, downloadedMs: T0 - 60_000 },
  divineChaos: 200,
  exaltedChaos: 0.5,
  categories: [{ category: 'Currency', lines: matched, thin: 0 }],
  matched,
  rows,
});

export const empty = (state: 'no-league' | 'no-pass' | 'unreadable'): EconomyAnswer => ({
  ok: true,
  league: state === 'no-league' ? null : LeagueIdSchema.parse(LEAGUE),
  state,
  pass: null,
  divineChaos: null,
  exaltedChaos: null,
  categories: [],
  matched: 0,
  rows: [],
});

type Reply = HubRead<EconomyAnswer> | 'hold';

type Fake = HubDeps & {
  readonly paths: string[];
  readonly queue: Reply[];
  readonly resync: () => void;
  readonly release: (reply: Reply) => void;
};

/** Answers from `queue` in order, the last reply repeating; 'hold' keeps the read open until `release`. */
export const fakeDeps = (): Fake => {
  const paths: string[] = [];
  const queue: Reply[] = [];
  const resyncs: (() => void)[] = [];
  let last: Reply = { kind: 'ok', status: 200, value: ready([]) };
  let held: ((reply: Reply) => void) | null = null;
  const answer = async <T>(reply: Reply, schema: z.ZodType<T>): Promise<HubRead<T>> => {
    if (reply === 'hold') {
      return new Promise<HubRead<T>>((resolve, reject) => {
        held = (next) => {
          answer(next, schema).then(resolve, reject);
        };
      });
    }
    if (reply.kind !== 'ok') {
      return Promise.resolve(reply);
    }
    const parsed = schema.safeParse(reply.value);
    return Promise.resolve(
      parsed.success
        ? { kind: 'ok', status: 200, value: parsed.data }
        : { kind: 'unparsed', detail: parsed.error.message },
    );
  };
  return {
    read: async <T>(path: string, schema: z.ZodType<T>): Promise<HubRead<T>> => {
      paths.push(path);
      const reply = queue.shift() ?? last;
      if (reply !== 'hold') {
        last = reply;
      }
      return answer(reply, schema);
    },
    fetch: async () => Promise.resolve({ kind: 'down', cause: 'not used' }),
    on: () => () => undefined,
    onResync: (read) => {
      resyncs.push(read);
      return () => undefined;
    },
    paths,
    queue,
    resync: () => {
      for (const read of resyncs) {
        read();
      }
    },
    release: (reply) => {
      held?.(reply);
      held = null;
    },
  };
};

export const ok = (value: EconomyAnswer): Reply => ({ kind: 'ok', status: 200, value });

export const params = (path: string): URLSearchParams =>
  new URLSearchParams(path.split('?')[1] ?? '');

export const mountScreen = async (deps: Fake): Promise<VueWrapper> => {
  const wrapper = mount(EconomyScreen, {
    props: { game: 'poe2', query: {} },
    global: { provide: { [HUB_DEPS]: deps } },
    attachTo: document.body,
  });
  await flushPromises();
  return wrapper;
};

/** A clean page at T0 on the Economy screen's address. */
export const openPage = (hash = '#/market/economy'): void => {
  vi.useFakeTimers();
  vi.setSystemTime(T0);
  window.location.hash = hash;
  // The page route is module-level: settle it now, or the previous test's query lands after this mount.
  window.dispatchEvent(new HashChangeEvent('hashchange'));
};
