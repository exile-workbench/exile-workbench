// shareReads (S14 HS9, R21): a decorator over HUB_DEPS that sends one GET per path where the shell and a screen ask for the same one together: a read joins the one under way, and during the page's load an answer already here is taken again. The bus's first hello joins only the reads still under way: what was answered before it may be stale. A bus frame, a later resync and any write drop what is held, so a read after them asks the daemon, and past the load no answer is kept.
import { z } from 'zod';
import { parseRead, type HubInit, type HubRead } from './api.ts';
import type { HubDeps } from './deps.ts';

/** How long after the shell's start an answer is taken again. */
const LOAD_MS = 2000;

type Held = { readonly answer: Promise<HubRead<unknown>>; readonly state: { settled: boolean } };

const isWrite = (init: HubInit | undefined): boolean => (init?.method ?? 'GET') !== 'GET';

/** The held GETs by path: `take` joins or asks, `drop` forgets them all, `dropAnswered` those no read waits for. */
const heldReads = (read: HubDeps['read'], loading: () => boolean) => {
  const held = new Map<string, Held>();
  const ask = (path: string): Held => {
    const state = { settled: false };
    const answer = read(path, z.unknown()).finally(() => {
      state.settled = true;
    });
    return { answer, state };
  };
  const dropAnswered = (): void => {
    for (const [path, { state }] of held) {
      if (state.settled) {
        held.delete(path);
      }
    }
  };
  return {
    drop: (): void => {
      held.clear();
    },
    dropAnswered,
    take: async (path: string): Promise<HubRead<unknown>> => {
      if (!loading()) {
        dropAnswered();
      }
      const known = held.get(path);
      const entry = known ?? ask(path);
      held.set(path, entry);
      const answer = await entry.answer;
      // A failure is never kept: a Retry asks again. Past the load no answer is.
      if ((answer.kind !== 'ok' || !loading()) && held.get(path) === entry) {
        held.delete(path);
      }
      return answer;
    },
  };
};

export const shareReads = (deps: HubDeps, nowMs: () => number): HubDeps => {
  const loadEnds = nowMs() + LOAD_MS;
  const loading = (): boolean => nowMs() < loadEnds;
  const { take, drop, dropAnswered } = heldReads(deps.read, loading);
  const last: { frame: unknown; inResync: boolean } = { frame: null, inResync: false };

  const write = async <T>(send: () => Promise<T>): Promise<T> => {
    drop();
    try {
      return await send();
    } finally {
      drop();
    }
  };

  return {
    read: async (path, schema, init) =>
      isWrite(init)
        ? write(async () => deps.read(path, schema, init))
        : parseRead(await take(path), schema),
    fetch: async (path, init) =>
      isWrite(init) ? write(async () => deps.fetch(path, init)) : deps.fetch(path, init),
    on: (kind, handler) =>
      deps.on(kind, (frame) => {
        // Once per frame: the handlers of one frame share their reads.
        if (frame !== last.frame) {
          last.frame = frame;
          drop();
        }
        handler(frame);
      }),
    onResync: (read) =>
      deps.onResync(() => {
        // Once per round; the first hello joins the load's reads still under way.
        if (!last.inResync) {
          last.inResync = true;
          queueMicrotask(() => {
            last.inResync = false;
          });
          if (loading()) {
            dropAnswered();
          } else {
            drop();
          }
        }
        read();
      }),
  };
};
