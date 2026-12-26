// The screen price's layer on the overlay's page (S39 R2, R13-R19): its own small Vue app over every widget, drawn from main's events, and the confirmation to main once the labels are off the screen. Both games mount it: ee2/0003 and the PoE1 registration. Exports mountScreenLabels.
import { createApp, h, nextTick, shallowRef } from 'vue';
import {
  SCREEN_CLEARED_EVENT,
  SCREEN_PRICE_EVENT,
  screenEventOf,
  type ScreenPriceEvent,
} from '@exile-workbench/price-panel/screen-event';
import ScreenLabels from '@exile-workbench/price-panel/ScreenLabels.vue';
import { copyKeysOf } from './screen-key.ts';

type ScreenClearedEvent = {
  readonly name: typeof SCREEN_CLEARED_EVENT;
  readonly payload: { readonly seq: number };
};

/** The renderer's IPC, the members the layer uses (EE2's and APT's `MainProcess`). */
export type ScreenIpc = {
  readonly onEvent: {
    (name: typeof SCREEN_PRICE_EVENT, listener: (payload: unknown) => void): unknown;
    /** The host hides every widget while the player holds Alt. */
    (
      name: 'MAIN->OVERLAY::visibility',
      listener: (event: { readonly isVisible: boolean }) => void,
    ): unknown;
  };
  readonly sendEvent: (event: ScreenClearedEvent) => void;
};

const nextFrame = async (): Promise<void> =>
  new Promise((resolve) => {
    globalThis.requestAnimationFrame(() => {
      resolve();
    });
  });

/**
 * `unit` is the price window's and `priceCheck` the widget that holds the keys, both read at each draw. The page in a browser (APT's "Open in Browser") draws nothing: it
 * stands over no game, and main takes a confirmation only from the page that drew.
 */
export const mountScreenLabels = (
  ipc: ScreenIpc,
  unit: () => 'chaos' | 'exalted',
  priceCheck: () => unknown,
): void => {
  if (!globalThis.navigator.userAgent.includes('Electron')) {
    return;
  }
  const shown = shallowRef<Extract<ScreenPriceEvent, { kind: 'show' }> | null>(null);
  const isHidden = shallowRef(false);
  ipc.onEvent('MAIN->OVERLAY::visibility', ({ isVisible }) => {
    isHidden.value = !isVisible;
  });
  const clear = async (seq: number): Promise<void> => {
    shown.value = null;
    await nextTick();
    // The first frame paints the page without the labels, the second starts once that one is done.
    await nextFrame();
    await nextFrame();
    ipc.sendEvent({ name: SCREEN_CLEARED_EVENT, payload: { seq } });
  };
  ipc.onEvent(SCREEN_PRICE_EVENT, (payload) => {
    const event = screenEventOf(payload);
    if (event?.kind === 'show') {
      shown.value = event;
    } else if (event !== null) {
      clear(event.seq).catch(() => undefined);
    }
  });
  const root = globalThis.document.createElement('div');
  globalThis.document.body.append(root);
  // The settings are asked only for a draw: this mount runs before the host has loaded its settings.
  createApp({
    render: () =>
      shown.value === null || isHidden.value
        ? null
        : h(ScreenLabels, {
            shown: shown.value,
            unit: unit(),
            copyKeys: copyKeysOf(priceCheck()),
          }),
  }).mount(root);
};
