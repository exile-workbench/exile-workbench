// The price door (S6 R29, X34): the panel's one way to the daemon, POST /ew/price on main's own origin, which adds the
// token and forwards it. No client timeout on purpose: a run has no deadline (S4 R46); only a daemon that stops answering its
// status ends an ask (S20 R27). A new item cuts the ask before
// it, so a stale ask never holds a connection to main and asks queued behind it never flush in a burst (in-game 01.11 D2).
// A cut, or the panel unmounting (`close`), hangs up on the daemon, which cancels a run no other caller awaits (S6 R23a).
// S21 R2, R19: the body is the game adapter's `requestOf(item)`, `refresh` the only member the door adds.
import type { PriceProgress, PriceRequest } from '@exile-workbench/contracts';
import type {
  DoorFetch,
  PanelHost,
  PanelItem,
  PriceGameAdapter,
  ProgressEvent,
} from './adapter.ts';
import { createDaemonWait, detach } from './daemon-wait.ts';
import { windowClock, type Clock } from './limits.ts';
import { watchSilence } from './silence.ts';
import {
  canRefresh,
  reduceAnswer,
  STILL_NOT_READY,
  type PanelView,
  type PriceReply,
} from './panel-state.ts';

/** What the panel draws: `running` with no reply, then the reply's view and whether the refresh button shows. */
export type DoorOutcome = {
  readonly view: PanelView;
  readonly reply: PriceReply | null;
  readonly canRefresh: boolean;
  /** S21 R19: the current send's latest progress while it runs, null otherwise. */
  readonly progress: PriceProgress | null;
  /** S16 R35: an outcome of the panel's own re-ask, never auto-copied (the user may have copied something since). */
  readonly reasked?: true;
};

export type PriceDoor = {
  /**
   * The window shows this item: one ask when its body (the item, the game's unit, the pick) changed, none otherwise. `press` is the
   * owner's key on the item: it asks again after a settled answer (the daemon's cache answers), never while one runs.
   * `reask` marks the panel's own ask after a league switch (S16 R41) as a re-ask: never auto-copied (S16 R35).
   */
  readonly show: (
    item: PanelItem,
    options?: { readonly press?: boolean; readonly reask?: true },
  ) => Promise<void>;
  /** The refresh button: one ask with `refresh: true`, only on a cached answer. */
  readonly refresh: () => Promise<void>;
  /** "Try again" on a refusal or a fault (S20 R20): the last ask once more as it was, the picked unique included. */
  readonly retry: () => Promise<void>;
  /** The panel or widget goes away: the ask in flight is aborted, so the daemon cancels its run (S6 R23a). */
  readonly close: () => void;
};

const ASK_ID_BYTES = 8;

/** S21 R19: a fresh ask id, 8 random bytes as lower-case hex. */
const newAskId = (): string =>
  Array.from(globalThis.crypto.getRandomValues(new Uint8Array(ASK_ID_BYTES)), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('');

/** S21 R19: the current send's id and its progress, taken only while it runs and only in rising `seq`. */
const progressTracker = (
  host: Pick<PanelHost, 'onProgress'>,
  onProgress: (progress: PriceProgress) => void,
) => {
  const state: { ask: string | null; seq: number } = { ask: null, seq: -1 };
  const take = (event: ProgressEvent): void => {
    if (state.ask === null || event.progress.ask !== state.ask || event.seq <= state.seq) {
      return;
    }
    state.seq = event.seq;
    onProgress(event.progress);
  };
  // R20: one listener per door, from its creation to its close.
  const unsubscribe = host.onProgress(take);
  return {
    begin: (): string => {
      const ask = newAskId();
      state.ask = ask;
      state.seq = -1;
      return ask;
    },
    /** The send `ask` settled or was cut: its progress ends, a newer send's goes on. */
    end: (ask: string): void => {
      if (state.ask === ask) {
        state.ask = null;
      }
    },
    stop: (): void => {
      state.ask = null;
      unsubscribe();
    },
  };
};

const RUNNING = {
  view: 'running',
  reply: null,
  canRefresh: false,
  progress: null,
} as const satisfies DoorOutcome;

/** No answer from main is the fault view's reply, its cause kept for the panel. */
const noAnswer = (e: unknown): PriceReply => ({
  kind: 'no-answer',
  cause: e instanceof Error ? e.message : String(e),
});

const call = async (
  fetchImpl: DoorFetch,
  path: '/ew/price' | '/ew/status',
  init: Parameters<DoorFetch>[1],
): Promise<PriceReply> => {
  try {
    const res = await fetchImpl(path, init);
    return { kind: 'answer', httpStatus: res.status, text: await res.text() };
  } catch (e) {
    return noAnswer(e);
  }
};

const HTTP_OK = 200;

/** One send to main: POST /ew/price with the caller and the ask id. */
const askMain = async (
  wire: { readonly fetch: DoorFetch; readonly caller: 'panel' | 'quick' },
  tracker: { readonly end: (ask: string) => void },
  sent: { readonly request: PriceRequest; readonly ask: string; readonly signal: AbortSignal },
): Promise<PriceReply> => {
  const asked = await call(wire.fetch, '/ew/price', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-ew-caller': wire.caller,
      'x-ew-ask': sent.ask,
    },
    body: JSON.stringify(sent.request),
    signal: sent.signal,
  });
  tracker.end(sent.ask);
  return asked;
};

const settledOf = (reply: PriceReply): DoorOutcome => ({
  view: reduceAnswer(reply),
  reply,
  canRefresh: canRefresh(reply),
  progress: null,
});

type DoorDeps = {
  /** Who asks, sent as `x-ew-caller` for main's log: the price window's panel or the quick widget. */
  readonly caller: 'panel' | 'quick';
  readonly adapter: Pick<PriceGameAdapter, 'requestOf' | 'host'>;
  readonly onOutcome: (outcome: DoorOutcome) => void;
  /** The one-second clock of the daemon wait (absent = the renderer's) and of the silence watch (absent = none). */
  readonly clock?: Clock;
};

/** The cut of an ask whose daemon is hung; every other cut draws nothing. */
const HUNG = 'no answer and no sign of life';

/** S20 R27: the ask's answer, the ask cut once the daemon answers nothing any more; without a clock nothing is watched. */
const untilHung = async <T>(
  deps: DoorDeps,
  cut: AbortController,
  asked: Promise<T>,
): Promise<T> => {
  const { clock } = deps;
  const { host } = deps.adapter;
  if (clock === undefined) {
    return asked;
  }
  const watch = watchSilence({
    clock,
    alive: async () => {
      const reply = await call(host.fetch, '/ew/status', { method: 'GET' });
      return reply.kind === 'answer' && reply.httpStatus === HTTP_OK;
    },
    hung: () => {
      cut.abort(HUNG);
    },
  });
  const unheard = host.onProgress(watch.heard);
  try {
    return await asked;
  } finally {
    unheard();
    watch.stop();
  }
};

/** The door over `fetch`; `onOutcome` gets every view to draw, an answer only while its item is still shown. */
const createAskDoor = (deps: DoorDeps): PriceDoor => {
  const wire = { fetch: deps.adapter.host.fetch, caller: deps.caller };
  // The item's key is its body: the game's unit setting, read inside requestOf, changes it too.
  const keyOf = (item: PanelItem): string => JSON.stringify(deps.adapter.requestOf(item));
  const tracker = progressTracker(deps.adapter.host, (progress) => {
    deps.onOutcome({ ...RUNNING, progress });
  });
  let shownKey: string | null = null;
  // The shown item's ask: in flight, or settled with a 200. Only then does the same item again ask nothing.
  let shownSettled: 'in-flight' | 'ok' | 'retry' = 'retry';
  let held: { readonly item: PanelItem; readonly reply: PriceReply } | null = null;
  // The ask in flight's cut: the next send aborts it.
  let inFlight: AbortController | null = null;
  // The last send as it was (a refresh keeps `refresh: true`), for the panel's one re-ask.
  let last: { readonly item: PanelItem; readonly request: PriceRequest } | null = null;

  const send = async (item: PanelItem, request: PriceRequest): Promise<void> => {
    const key = keyOf(item);
    last = { item, request };
    inFlight?.abort();
    const cut = new AbortController();
    inFlight = cut;
    held = null;
    shownSettled = 'in-flight';
    const ask = tracker.begin();
    deps.onOutcome(RUNNING);
    const asked = askMain(wire, tracker, { request, ask, signal: cut.signal });
    const reply = await untilHung(deps, cut, asked);
    if (inFlight === cut) {
      inFlight = null;
    }
    if (key !== shownKey || (cut.signal.aborted && cut.signal.reason !== HUNG)) {
      return;
    }
    shownSettled = reply.kind === 'answer' && reply.httpStatus === HTTP_OK ? 'ok' : 'retry';
    held = { item, reply };
    deps.onOutcome(settledOf(reply));
  };

  return {
    show: async (item, options) => {
      const key = keyOf(item);
      const asksAgain =
        shownSettled === 'retry' || (options?.press === true && shownSettled === 'ok');
      if (key === shownKey && !asksAgain) {
        return;
      }
      shownKey = key;
      await send(item, deps.adapter.requestOf(item));
    },
    refresh: async () => {
      if (held !== null && canRefresh(held.reply)) {
        await send(held.item, { ...deps.adapter.requestOf(held.item), refresh: true });
      }
    },
    retry: async () =>
      last !== null && keyOf(last.item) === shownKey ? send(last.item, last.request) : undefined,
    close: () => {
      tracker.stop();
      inFlight?.abort();
      inFlight = null;
      shownKey = null;
      shownSettled = 'retry';
    },
  };
};

/**
 * The panel's door (S16 R35, a Decorator over the ask door): an ask main answers "the daemon is starting" (a 502 that
 * spent nothing) waits for the daemon and asks the same item once more; the user's next item or the close ends the wait,
 * and the re-ask's own answer never waits again.
 */
/** What the panel's door draws: a re-ask's outcomes marked, the wait's final state, a lost promise as a fault. */
const drawerOf = (onOutcome: DoorDeps['onOutcome'], shown: { readonly reasked: boolean }) => {
  const draw = (outcome: DoorOutcome): void => {
    onOutcome(shown.reasked ? { ...outcome, reasked: true } : outcome);
  };
  return {
    draw,
    final: (): void => {
      draw(settledOf({ kind: 'no-answer', cause: STILL_NOT_READY }));
    },
    drawError: (e: unknown): void => {
      draw(settledOf(noAnswer(e)));
    },
  };
};

export const createPriceDoor = (deps: DoorDeps): PriceDoor => {
  const shown = { reasked: false };
  const { draw, final, drawError } = drawerOf(deps.onOutcome, shown);
  const wait = createDaemonWait({
    read: async () => call(deps.adapter.host.fetch, '/ew/status', { method: 'GET' }),
    clock: deps.clock ?? windowClock(),
    onState: (reply) => {
      draw(settledOf(reply));
    },
    onError: drawError,
  });
  const door = createAskDoor({
    ...deps,
    onOutcome: (outcome) => {
      if (outcome.view !== 'starting') {
        draw(outcome);
        return;
      }
      if (shown.reasked) {
        final();
        return;
      }
      draw(outcome);
      wait.start({
        ready: () => {
          shown.reasked = true;
          detach(door.retry(), drawError);
        },
        gaveUp: final,
      });
    },
  });
  const owner = (): void => {
    wait.stop();
    shown.reasked = false;
  };
  return {
    show: async (item, options) => {
      owner();
      shown.reasked = options?.reask === true;
      await door.show(item, options);
    },
    refresh: async () => {
      owner();
      await door.refresh();
    },
    retry: async () => {
      owner();
      await door.retry();
    },
    close: () => {
      owner();
      door.close();
    },
  };
};
