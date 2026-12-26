// The quick price (S6 R5, R32): the price-check widget's two settings and their defaults, the quick key's host action,
// the upgrade of a stored config on every load, and the registration that hands the quick widget its host.
// EE2 owns `configVersion`: a number of ours would collide with its next release's, so the upgrade bumps none.
import { defineComponent, h, type Component, type DefineComponent, type PropType } from 'vue';
import type { Poe2PriceRequest } from '@exile-workbench/contracts';
import type { DoorFetch } from '@exile-workbench/price-panel/adapter';
import { nextWmId } from '../next-wm-id.ts';
import type { BuildSearches } from '../stash-searches/deadly-search.ts';
import { offerStashSearches } from '../stash-searches/offer-searches.ts';
import { DEFAULT_SCREEN_KEY } from './screen-key.ts';

/** The quick widget's type, and the `copy-item` target main sends the quick key's item text to. */
export const QUICK_TYPE = 'price-suggest-quick';

export type QuickSettings = {
  /** null = no key registered (the user cleared it). */
  readonly suggestQuickKey: string | null;
  readonly suggestAutoCopy: boolean;
  /** S39 R1: the screen price's key; null = none. */
  readonly screenPriceKey: string | null;
};

/** PoE2's defaults: CapsLock is the user's choice, auto-copy on as PoE1's. */
export const QUICK_DEFAULTS = {
  suggestQuickKey: 'CapsLock',
  suggestAutoCopy: true,
  screenPriceKey: DEFAULT_SCREEN_KEY,
} as const satisfies QuickSettings;

/** The fields of an EE2 widget the quick widget reads (EE2's `Widget`, written out: its type lives in the vendor tree). */
export type QuickWidgetConfig = {
  readonly wmId: number;
  readonly wmType: string;
  readonly wmTitle: string;
  readonly wmWants: 'show' | 'hide';
  readonly wmZorder: number | 'exclusive' | null;
  readonly wmFlags: readonly string[];
};

/** A fresh quick widget: hidden, exclusive, closed by a click away (`hide-on-blur`), not listed in EE2's menu. */
const initInstance = (): QuickWidgetConfig => ({
  wmId: 0,
  wmType: QUICK_TYPE,
  wmTitle: '',
  wmWants: 'hide',
  wmZorder: 'exclusive',
  wmFlags: ['hide-on-blur', 'menu::skip'],
});

/** The key's host action: `copy-item` to the quick widget, the overlay taking focus so Esc reaches it. */
export const quickAction = (
  priceCheck: object,
): {
  readonly shortcut: string;
  readonly action: {
    readonly type: 'copy-item';
    readonly target: string;
    readonly focusOverlay: true;
  };
} | null => {
  const key: unknown = Reflect.get(priceCheck, 'suggestQuickKey');
  if (typeof key !== 'string' || key === '') {
    return null;
  }
  return { shortcut: key, action: { type: 'copy-item', target: QUICK_TYPE, focusOverlay: true } };
};

type StoredWidget = Record<string, unknown>;

/**
 * A stored config gains the settings where absent (a cleared key stays null) and one quick widget with a fresh
 * id. Runs on every load beside EE2's own steps; `configVersion` is left as it is.
 */
export const upgradeQuick = (config: { readonly widgets: StoredWidget[] }): void => {
  const priceCheck = config.widgets.find((w) => w['wmType'] === 'price-check');
  if (priceCheck !== undefined) {
    for (const [key, value] of Object.entries(QUICK_DEFAULTS)) {
      if (priceCheck[key] === undefined) {
        priceCheck[key] = value;
      }
    }
  }
  if (!config.widgets.some((w) => w['wmType'] === QUICK_TYPE)) {
    config.widgets.push({ ...initInstance(), wmId: nextWmId(config.widgets) });
  }
  offerStashSearches(config);
};

/** The quick key's event from main (EE2's `MAIN->CLIENT::item-text`, the members the widget reads). */
export type ItemTextEvent = {
  readonly target: string;
  readonly clipboard: string;
  /** The cursor's screen point at the press (APT main's `screen.getCursorScreenPoint()`). */
  readonly position: { readonly x: number; readonly y: number };
};

/** What the patched EE2 hands the quick widget: its IPC, main's origin and the user's settings. */
export type QuickHost = {
  /** Subscribes to main's item-text events; the returned function unsubscribes (the widget's unmount). */
  readonly onItemText: (listener: (event: ItemTextEvent) => void) => () => void;
  readonly fetch: DoorFetch;
  readonly setClipboard: (text: string) => void;
  /** Gives the focus back to the game (EE2's `OVERLAY->MAIN::focus-game`). */
  readonly focusGame: () => void;
  /** The price-check widget's settings, read at each ask. */
  readonly settings: () => {
    /** S25 R10: EE2's coreCurrency, a unit of the poe2 branch. */
    readonly unit: Poe2PriceRequest['unit'];
    readonly suggestAutoCopy: boolean;
  };
  /** EE2's widget frame (`Widget.vue`), which places and shows the widget. */
  readonly frame: Component;
  /** S21 R17: subscribes to main's progress relay (`MAIN->CLIENT::ew-price-progress`), its payload unparsed. */
  readonly onProgress: (listener: (payload: unknown) => void) => () => void;
};

/** EE2's `CLIENT->MAIN::user-action` event of `set-clipboard` (the action 0003 adds to `IpcUserAction`). */
export type SetClipboardEvent = {
  readonly name: 'CLIENT->MAIN::user-action';
  readonly payload: { readonly action: 'set-clipboard'; readonly text: string };
};

/**
 * `setClipboard` over EE2's main bus: main writes the clipboard (apt/0004, S6 R13), so auto-copy works while the
 * overlay lacks focus, where the renderer's `navigator.clipboard` is refused.
 */
export const mainBusClipboard =
  (sendEvent: (event: SetClipboardEvent) => void) =>
  (text: string): void => {
    sendEvent({ name: 'CLIENT->MAIN::user-action', payload: { action: 'set-clipboard', text } });
  };

/**
 * What the price-check panel reads of EE2's host: main's clipboard, the user's settings and the progress relay. The
 * PoE2 adapter builds the package's `PanelHost` from it.
 */
export type Ee2PanelHost = Pick<QuickHost, 'setClipboard' | 'settings' | 'onProgress'> & {
  /** S48 R14: main's `MAIN->CLIENT::ew-daemon-ready`, which the plugin panel host reads its list again on. */
  readonly onDaemonReady?: (listener: () => void) => () => void;
  /** S6 R53: the stash searches that follow his build, as it has them by now. Absent = the fixed list. */
  readonly deadly?: { value: BuildSearches };
};

// The seam across the vendor tree: 0003 registers EE2's host once at load, before any price window mounts, and the
// `ew-price-panel` wrapper (mounted by 0001 with `:item` alone, R3) reads it. No prop or provide reaches it there.
// lift-verified 2026-10-28 no-restricted-syntax "Module-level let" fires without it
// eslint-disable-next-line no-restricted-syntax -- the one registration slot across the vendor tree, written once by 0003
let registeredPanelHost: Ee2PanelHost | null = null;

/** 0003's registration of the panel's host; null clears it (tests). */
export const setPanelHost = (host: Ee2PanelHost | null): void => {
  registeredPanelHost = host;
};

/** The registered host; without one the panel asks in exalted and copies nothing. */
export const panelHost = (): Ee2PanelHost | null => registeredPanelHost;

/** EE2's `WidgetSpec` of the quick widget: one instance. */
type QuickWidgetSpec = {
  readonly type: string;
  readonly instances: 'single';
  readonly initInstance: () => QuickWidgetConfig;
};

/** The registered widget: EE2's spec on a component that renders the quick widget with its host. */
export const quickWidget = (
  widget: DefineComponent<{ config: QuickWidgetConfig; host: QuickHost }>,
  host: QuickHost,
): Component & { readonly widget: QuickWidgetSpec } => {
  const spec: QuickWidgetSpec = { type: QUICK_TYPE, instances: 'single', initInstance };
  const config: { type: PropType<QuickWidgetConfig>; required: true } = {
    type: Object,
    required: true,
  };
  return Object.assign(
    defineComponent({
      name: 'EwQuickPrice',
      props: { config },
      setup: (props) => () => h(widget, { config: props.config, host }),
    }),
    { widget: spec },
  );
};
