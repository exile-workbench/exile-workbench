// The PoE1 mount's one registration (S24 R5, R6, R11): apt/0008 hands it APT's renderer IPC, the price-check widget's
// config and APT's widget frame at load, before any price window mounts. It builds the host the price panel and the
// quick widget share (the PoE2 mount's QuickHost shape: EE2 forked APT's IPC) and answers it for the quick widget's
// registration (poe1Quick.widget); it mounts the screen price's labels too (S39). Exports registerPoe1, poe1Host, setPoe1Host.
import type { Component } from 'vue';
import { mainOriginFetch } from '../poe2-panel/poe2-adapter.ts';
import {
  mainBusClipboard,
  type ItemTextEvent,
  type QuickHost,
  type SetClipboardEvent,
} from '../poe2-panel/quick/quick-config.ts';
import { mountScreenLabels, type ScreenIpc } from '../poe2-panel/quick/screen-labels.ts';

type Subscription = { readonly abort: () => void };

/** The members of APT's renderer IPC (`MainProcess`, `web/background/IPC.ts`) the PoE1 mount uses. */
export type AptIpc = {
  readonly sendEvent: (
    event:
      | Parameters<ScreenIpc['sendEvent']>[0]
      | SetClipboardEvent
      | { readonly name: 'OVERLAY->MAIN::focus-game'; readonly payload: undefined },
  ) => void;
  /** APT answers an AbortController: aborting it unsubscribes. */
  readonly onEvent: {
    (
      name: 'MAIN->OVERLAY::visibility',
      listener: (event: { readonly isVisible: boolean }) => void,
    ): Subscription;
    (name: 'MAIN->CLIENT::item-text', listener: (event: ItemTextEvent) => void): Subscription;
    (
      name: 'MAIN->CLIENT::ew-price-progress' | 'MAIN->CLIENT::ew-screen-price',
      listener: (payload: unknown) => void,
    ): Subscription;
  };
};

// The seam across the vendor tree: apt/0008 registers APT's host once at load, Poe1PricePanel (mounted by apt/0007 with
// `:item` alone) reads it. No prop or provide reaches it there.
// lift-verified 2026-11-29 no-restricted-syntax "Module-level let" fires without it
// eslint-disable-next-line no-restricted-syntax -- the one registration slot across the vendor tree, written once by apt/0008
let registered: QuickHost | null = null;

/** apt/0008's registration of the host; null clears it (tests). */
export const setPoe1Host = (host: QuickHost | null): void => {
  registered = host;
};

/** The registered host; without one the panel copies nothing and shows no progress. */
export const poe1Host = (): QuickHost | null => registered;

/** The auto-copy member apt/0008 adds to the price-check widget (default on, S24 R6). */
const autoCopyOf = (priceCheck: unknown): boolean =>
  typeof priceCheck !== 'object' ||
  priceCheck === null ||
  Reflect.get(priceCheck, 'suggestAutoCopy') !== false;

/** Builds and registers the shared host, and answers it for the quick widget. */
export const registerPoe1 = (deps: {
  readonly ipc: AptIpc;
  readonly priceCheck: () => unknown;
  readonly frame: Component;
}): QuickHost => {
  const { ipc } = deps;
  const host: QuickHost = {
    onItemText: (listener) => {
      const subscription = ipc.onEvent('MAIN->CLIENT::item-text', listener);
      return () => {
        subscription.abort();
      };
    },
    fetch: mainOriginFetch,
    setClipboard: mainBusClipboard((event) => {
      ipc.sendEvent(event);
    }),
    focusGame: () => {
      ipc.sendEvent({ name: 'OVERLAY->MAIN::focus-game', payload: undefined });
    },
    // The PoE1 adapter asks in its own unit (request.ts); `unit` is the shared shape's member, unread under PoE1.
    settings: () => ({ unit: 'chaos', suggestAutoCopy: autoCopyOf(deps.priceCheck()) }),
    frame: deps.frame,
    onProgress: (listener) => {
      const subscription = ipc.onEvent('MAIN->CLIENT::ew-price-progress', listener);
      return () => {
        subscription.abort();
      };
    },
  };
  setPoe1Host(host);
  mountScreenLabels(ipc, () => 'chaos', deps.priceCheck);
  return host;
};
