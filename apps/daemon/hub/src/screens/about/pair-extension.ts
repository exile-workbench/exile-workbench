// The Hub's pair row (S32 R6, D-S32-3): sends `{ kind: 'pair', token }` to the extension through chrome.runtime.sendMessage, waits 10000 ms for its answer (S32 timer table) and answers the text to show. The token is only ever the message body, never returned, shown or logged.
import {
  EXTENSION_ID,
  PairAnswerSchema,
  type PairMessage,
  type PairRefusal,
} from '@exile-workbench/contracts/browser-ext';
import { STALE_TEXT } from '../../shell/api.ts';

/** The slice of `chrome.runtime` a page under `externally_connectable` has; the callback form the platform probe proved (no `@types/chrome` in the Hub). */
export type PairRuntime = {
  readonly sendMessage: (
    extensionId: string,
    message: PairMessage,
    answer: (reply: unknown) => void,
  ) => void;
};

export type PairClock = {
  readonly setTimer: (run: () => void, ms: number) => number;
  readonly clearTimer: (id: number) => void;
  readonly nowMs: () => number;
};

export type PairDeps = {
  readonly runtime: PairRuntime | undefined;
  readonly token: () => string | null;
  readonly clock: PairClock;
};

/** What the row shows: one sentence and the time the outcome came. */
export type PairShown = { readonly ok: boolean; readonly text: string; readonly atMs: number };

export const CONFIRM_TEXT = "Confirm in the Exile Workbench extension's popup";
export const ABSENT_TEXT = 'Extension not installed or not enabled in this browser';
const UNREAD_TEXT = "The extension's answer was not understood: update the extension";
// The shell's stale-token text, as a sentence of its own on this row.
const NO_TOKEN_TEXT = `${STALE_TEXT.charAt(0).toUpperCase()}${STALE_TEXT.slice(1)}`;
const WAIT_MS = 10000;

// Each refusal of S32 R7 in the user's words, with the way out.
const REFUSALS = {
  'bad-message': 'The extension did not understand the request: update the extension',
  'foreign-origin': 'The extension refused this address: open the Hub on 127.0.0.1',
  'no-daemon': 'The extension could not reach the daemon on this port',
  'token-refused': "The daemon refused this page's token: reload the page and pair again",
  timeout: 'The daemon did not answer the extension in time: pair again',
  'storage-failed': 'The browser refused to save the pairing: pair again',
} as const satisfies Readonly<Record<PairRefusal, string>>;

// No reply is Chrome's "no listener" answer (lastError set).
const textOf = (reply: unknown): { readonly ok: boolean; readonly text: string } => {
  if (reply === undefined) {
    return { ok: false, text: ABSENT_TEXT };
  }
  const parsed = PairAnswerSchema.safeParse(reply);
  if (!parsed.success) {
    return { ok: false, text: UNREAD_TEXT };
  }
  return parsed.data.ok
    ? { ok: true, text: CONFIRM_TEXT }
    : { ok: false, text: REFUSALS[parsed.data.reason] };
};

/** Sends one pair message and answers what to show; never rejects. */
export const pairExtension = async (deps: PairDeps): Promise<PairShown> => {
  const { runtime, clock } = deps;
  const shown = (outcome: { readonly ok: boolean; readonly text: string }): PairShown => ({
    ...outcome,
    atMs: clock.nowMs(),
  });
  if (runtime === undefined) {
    return shown({ ok: false, text: ABSENT_TEXT });
  }
  const token = deps.token();
  if (token === null) {
    return shown({ ok: false, text: NO_TOKEN_TEXT });
  }
  return new Promise<PairShown>((resolve) => {
    const state = { settled: false };
    const settle = (outcome: { readonly ok: boolean; readonly text: string }): void => {
      if (!state.settled) {
        state.settled = true;
        clock.clearTimer(timer);
        resolve(shown(outcome));
      }
    };
    const timer = clock.setTimer(() => {
      settle({ ok: false, text: ABSENT_TEXT });
    }, WAIT_MS);
    try {
      runtime.sendMessage(EXTENSION_ID, { kind: 'pair', token }, (reply) => {
        settle(textOf(reply));
      });
    } catch {
      // Chrome throws when no installed extension has this id.
      settle({ ok: false, text: ABSENT_TEXT });
    }
  });
};

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null;

/** The page's `chrome.runtime`, read at call time: present only when an installed extension lists this origin. */
export const pageRuntime = (): PairRuntime | undefined => {
  const chrome: unknown = Reflect.get(globalThis, 'chrome');
  const runtime: unknown = isRecord(chrome) ? chrome['runtime'] : undefined;
  const send: unknown = isRecord(runtime) ? runtime['sendMessage'] : undefined;
  if (typeof send !== 'function') {
    return undefined;
  }
  return {
    sendMessage: (id, message, answer) => {
      Reflect.apply(send, runtime, [
        id,
        message,
        (reply: unknown) => {
          // Reading lastError marks Chrome's "no listener" error as handled: no console line.
          Reflect.get(Object(runtime), 'lastError');
          answer(reply);
        },
      ]);
    },
  };
};
