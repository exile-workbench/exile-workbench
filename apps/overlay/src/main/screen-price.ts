// The screen price's press in main (S39 R1-R4): one Alt+G starts the daemon's screen read and copies nothing. A newer press, Esc, a click or the game losing the front ends it. An answer is shown only for the press that still waits, the trade prices of its gems follow it (R26), and the last labels are confirmed gone before the next picture: createScreenPrice.
import { parseJson, type Game } from '@exile-workbench/contracts';
import { VisionAnswerSchema, type VisionRequest } from '@exile-workbench/contracts/vision';
import {
  clearedSeqOf,
  SCREEN_CLEARED_EVENT,
  SCREEN_PRICE_EVENT,
  type ClientPoint,
  type ScreenPriceEvent,
  type ScreenView,
} from '@exile-workbench/price-panel/screen-event';
import type { Clock } from '../adapters/clock.ts';
import { isScreenAction } from '../poe2-panel/quick/screen-key.ts';
import { messageOf } from './error-text.ts';
import type { EwDaemon } from './ew-routes.ts';
import { priceGems } from './gem-prices.ts';
import type { EventPipe } from './item-text-log.ts';

/** The read itself: above the program's own 3000 ms (R20). */
const ANSWER_MS = 4000;
/** How long a press waits for a daemon that still starts: a picture taken later is not of the press's screen. */
const STARTING_MS = 1000;
/** How long labels stay when nothing else takes them off: a player who walks away with the keyboard leaves the list. */
const SHOWN_MS = 20_000;
/** The same while a gem's price is waited for: over the bank's 30 s for each of its two requests, so only a daemon that went silent meets it. */
const WAITED_MS = 90_000;
/** How long the page may take to confirm that its labels are off the screen. */
const CLEARED_MS = 500;
/** uiohook's code of Esc. */
const ESCAPE = 1;
const OK = 200;

/** APT main's event pipe, the members this uses. */
export type ScreenPipe = EventPipe & {
  readonly onEventAnyClient: (
    name: typeof SCREEN_CLEARED_EVENT,
    cb: (payload: unknown) => void,
  ) => unknown;
};

/** APT main's game window and uiohook, the members this reads. */
export type ScreenHost = {
  readonly window: {
    /** The client rectangle in physical screen pixels. */
    readonly bounds: ClientPoint;
    readonly on: (event: 'active-change', listener: (isActive: unknown) => void) => unknown;
  };
  readonly input: {
    readonly on: (
      event: 'keydown' | 'mousedown' | 'wheel',
      listener: (event: { readonly keycode?: number }) => void,
    ) => unknown;
  };
};

type ScreenDeps = {
  readonly host: ScreenHost;
  readonly pipe: ScreenPipe;
  readonly daemon: () => Promise<EwDaemon>;
  /** The switch of Configure, read at each ask. */
  readonly isOn: () => boolean;
  /** The cursor in physical screen pixels. */
  readonly cursor: () => ClientPoint;
  readonly game: () => Game;
  readonly clock: Pick<Clock, 'after'>;
  readonly log: (line: string) => void;
};

type Run = { readonly gone: AbortController; readonly at: ClientPoint };

const failed = (why: string): ScreenView => ({ kind: 'failed', text: `not sure: ${why}` });

const STARTING = 'the daemon is still starting, press again in a few seconds';

/** The daemon's answer as what is drawn; null = the read was given up, so nothing is. */
const readScreen = async (
  state: EwDaemon,
  request: VisionRequest,
  gone: AbortSignal,
): Promise<ScreenView | null> => {
  if (state.kind === 'failed') {
    return (state.daemon?.state ?? 'failed') === 'failed'
      ? failed(`the daemon is not running: ${state.reason}`)
      : failed(STARTING);
  }
  const reply = await state.client.readScreen?.(JSON.stringify(request), gone);
  if (reply?.kind === 'hung-up') {
    return null;
  }
  if (reply?.kind !== 'answer') {
    return failed('the daemon does not answer');
  }
  const answer = parseJson(reply.body, VisionAnswerSchema, 'VisionAnswer');
  return reply.status === OK && answer.ok
    ? { kind: 'answer', answer: answer.value }
    : failed(`the daemon refused the read (${String(reply.status)})`);
};

/** R23: what was decided, never a text of the screen. */
const loggedOf = (view: ScreenView): string => {
  if (view.kind === 'failed') {
    return view.text;
  }
  const { answer } = view;
  switch (answer.kind) {
    case 'item':
      return 'an item';
    case 'list':
      return `a list of ${String(answer.rows.length)} rows, ${String(answer.unpriced)} without a price`;
    case 'not-sure':
      return answer.text;
  }
};

const isWaiting = (view: ScreenView): boolean =>
  view.kind === 'answer' &&
  view.answer.kind === 'list' &&
  view.answer.rows.some(({ item }) => item?.ask !== undefined);

/** The page's labels: taken off by number, and known to be off once the page confirmed the last number. */
const createLabels = ({ pipe, clock }: Pick<ScreenDeps, 'pipe' | 'clock'>) => {
  const state = { seq: 0, confirmed: 0, isShown: false, stopTimer: (): void => undefined };
  const waiting = new Set<() => void>();
  const send = (payload: ScreenPriceEvent): void => {
    pipe.sendEventTo('broadcast', { name: SCREEN_PRICE_EVENT, payload });
  };
  pipe.onEventAnyClient(SCREEN_CLEARED_EVENT, (payload) => {
    state.confirmed = Math.max(state.confirmed, clearedSeqOf(payload) ?? 0);
    for (const check of [...waiting]) {
      check();
    }
  });
  const clear = (): void => {
    state.stopTimer();
    if (state.isShown) {
      state.isShown = false;
      state.seq += 1;
      send({ kind: 'clear', seq: state.seq });
    }
  };
  return {
    show: ({ at, gone }: Run, view: ScreenView): void => {
      state.isShown = true;
      send({ kind: 'show', at, view });
      state.stopTimer();
      state.stopTimer = clock.after(isWaiting(view) ? WAITED_MS : SHOWN_MS, () => {
        gone.abort();
        clear();
      });
    },
    clear,
    /** R2: true once no label is on the screen, false when the page did not say so in time. */
    gone: async (): Promise<boolean> => {
      const { seq } = state;
      if (state.confirmed >= seq) {
        return true;
      }
      return new Promise<boolean>((resolve) => {
        const settle = (): void => {
          waiting.delete(check);
          cancel();
          const isGone = state.confirmed >= seq;
          // A clear lost while the page was loading: the next press asks for it again.
          state.isShown ||= !isGone;
          resolve(isGone);
        };
        const check = (): void => {
          if (state.confirmed >= seq) {
            settle();
          }
        };
        const cancel = clock.after(CLEARED_MS, settle);
        waiting.add(check);
      });
    },
  };
};

const isOver = (run: Run): boolean => run.gone.signal.aborted;

/** The one press of now (R4): its answer is shown, and each price that follows it; an ended press shows none. */
const createWaiting = (show: (run: Run, view: ScreenView) => void) => {
  const state: { run: Run | null } = { run: null };
  return {
    start: (at: ClientPoint): Run => {
      const run: Run = { gone: new AbortController(), at };
      state.run = run;
      return run;
    },
    end: (): void => {
      state.run?.gone.abort();
      state.run = null;
    },
    answered: (run: Run, view: ScreenView | null): void => {
      if (state.run === run && !isOver(run) && view !== null) {
        show(run, view);
      }
    },
  };
};

const atOf = (cursor: ClientPoint, bounds: ClientPoint): ClientPoint => ({
  x: Math.round(cursor.x - bounds.x),
  y: Math.round(cursor.y - bounds.y),
});

/** What takes the labels off and ends a read: the game loses the front, Esc, a click, or the list scrolls away. */
const onLeave = ({ window, input }: ScreenHost, dismiss: () => void): void => {
  window.on('active-change', (isActive) => {
    if (isActive !== true) {
      dismiss();
    }
  });
  input.on('keydown', ({ keycode }) => {
    if (keycode === ESCAPE) {
      dismiss();
    }
  });
  input.on('mousedown', dismiss);
  input.on('wheel', dismiss);
};

export type ScreenPrice = {
  /** Told of every copy key's press; true = the screen key's own, which is one picture and no copy (R2). */
  readonly press: (action: unknown) => boolean;
  /** Whether the action is the screen key's and its switch is off: the key is then left to the game. */
  readonly isOff: (action: unknown) => boolean;
};

/** R2: one press's read, the last labels gone first, then the daemon's answer, each with its limit and its reason, then the gems' prices. */
const createReader = (
  deps: ScreenDeps,
  labels: Pick<ReturnType<typeof createLabels>, 'gone'>,
  answered: ReturnType<typeof createWaiting>['answered'],
) => {
  /** Ends the run with the reason after `ms`, unless it ended or the returned cancel came first. */
  const endAfter = (run: Run, ms: number, why: string): (() => void) => {
    const cancel = deps.clock.after(ms, () => {
      answered(run, failed(why));
      run.gone.abort();
    });
    run.gone.signal.addEventListener('abort', cancel, { once: true });
    return cancel;
  };
  return async (run: Run): Promise<void> => {
    if (!(await labels.gone())) {
      answered(run, failed('the last prices were still on the screen, press again'));
      return;
    }
    if (isOver(run)) {
      return;
    }
    const stopStart = endAfter(run, STARTING_MS, STARTING);
    const state = await deps.daemon();
    stopStart();
    if (isOver(run)) {
      return;
    }
    const stopRead = endAfter(run, ANSWER_MS, 'the screen reader gave no answer in time');
    const request: VisionRequest = { game: deps.game(), cursor: run.at };
    const view = await readScreen(state, request, run.gone.signal);
    stopRead();
    answered(run, view);
    if (state.kind === 'running' && view?.kind === 'answer' && view.answer.kind === 'list') {
      await priceGems(state.client.price, view.answer, {
        gone: run.gone.signal,
        shown: (answer) => {
          answered(run, { kind: 'answer', answer });
        },
      });
    }
  };
};

export const createScreenPrice = (deps: ScreenDeps): ScreenPrice => {
  const { host, log } = deps;
  const labels = createLabels(deps);
  const waiting = createWaiting((run, view) => {
    log(`ew: screen price -> ${loggedOf(view)}`);
    labels.show(run, view);
  });
  const dismiss = (): void => {
    waiting.end();
    labels.clear();
  };
  onLeave(host, dismiss);

  const read = createReader(deps, labels, waiting.answered);

  return {
    isOff: (action) => isScreenAction(action) && !deps.isOn(),
    press: (action) => {
      // The press of any copy key ends the last read: its own answer takes the place.
      dismiss();
      if (!isScreenAction(action)) {
        return false;
      }
      const run = waiting.start(atOf(deps.cursor(), host.window.bounds));
      read(run).catch((error: unknown) => {
        log(`ew: screen price failed: ${messageOf(error)}`);
        waiting.answered(run, failed('the overlay could not ask for the read'));
      });
      return true;
    },
  };
};
