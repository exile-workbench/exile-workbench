// The My Market widget in EE2's config (S20 R29): its fresh config, the upgrade ee2/0003 runs on every load of a stored PoE2 config, and the registration that hands the widget its host. PoE1 shares `upgradeQuick` (S24 R6), so this upgrade is called beside it, never from it.
import { defineComponent, h, type Component, type DefineComponent, type PropType } from 'vue';
import { nextWmId } from '../next-wm-id.ts';
import type { QuickHost, QuickWidgetConfig } from '../quick/quick-config.ts';

export const MY_MARKET_TYPE = 'ew-my-market';
const TITLE = 'My Market';

/** EE2's `Anchor`: the point of the window the widget's corner or middle stands on, in percent. The frame moves it. */
type Anchor = { readonly pos: string; readonly x: number; readonly y: number };

export type MyMarketConfig = QuickWidgetConfig & { readonly anchor: Anchor };

/** What the widget takes of the host ee2/0003 builds. */
export type MyMarketHost = Pick<QuickHost, 'fetch' | 'frame'>;

// Between the game's two side panels, gone with the overlay's focus as EE2's notepad: it never stays over a fight.
const freshLook = (): Pick<MyMarketConfig, 'wmTitle' | 'wmFlags' | 'anchor'> => ({
  wmTitle: TITLE,
  wmFlags: ['invisible-on-blur'],
  anchor: { pos: 'tc', x: 50, y: 12 },
});

const fresh = (wmId: number): MyMarketConfig => ({
  wmId,
  wmType: MY_MARKET_TYPE,
  wmWants: 'hide',
  wmZorder: null,
  ...freshLook(),
});

type StoredWidget = Record<string, unknown>;

/** The mark that the widget was once in this config, on EE2's menu widget, the one no config is without. */
const KNOWN = 'ewMyMarketKnown';

const menuOf = (widgets: readonly object[]): object | undefined =>
  widgets.find((w) => Reflect.get(w, 'wmType') === 'menu');

/** Remembers that the config holds or held the widget, so a load never brings back one the user deleted. */
export const markMyMarketKnown = (widgets: readonly object[]): void => {
  const menu = menuOf(widgets);
  if (menu !== undefined && Reflect.get(menu, KNOWN) !== true) {
    Reflect.set(menu, KNOWN, true);
  }
};

/** A stored config gains the closed widget once; one already there, moved or deleted since, stays as he left it. */
export const upgradeMyMarket = (config: { readonly widgets: StoredWidget[] }): void => {
  const { widgets } = config;
  const menu = menuOf(widgets);
  const isKnown = menu !== undefined && Reflect.get(menu, KNOWN) === true;
  if (!isKnown && !widgets.some((w) => w['wmType'] === MY_MARKET_TYPE)) {
    widgets.push(fresh(nextWmId(widgets)));
  }
  markMyMarketKnown(widgets);
};

/** A widget made by the menu's Add (EE2's `create`) gets its look; true when it was one. */
export const initAdded = (config: MyMarketConfig): boolean => {
  if (config.wmFlags[0] !== 'uninitialized') {
    return false;
  }
  Object.assign(config, freshLook());
  return true;
};

/** EE2's `WidgetSpec`: `multi` is what lists it under the menu's Add, the way back after a delete. */
type MyMarketSpec = {
  readonly type: string;
  readonly instances: 'multi';
  readonly trNameKey: string;
  readonly defaultInstances: () => MyMarketConfig[];
};

/** @public ee2/0003 registers it: EE2's spec on a component that renders My Market with its host. */
export const myMarketWidget = (
  widget: DefineComponent<{ config: MyMarketConfig; host: MyMarketHost }>,
  host: MyMarketHost,
): Component & { readonly widget: MyMarketSpec } => {
  const spec: MyMarketSpec = {
    type: MY_MARKET_TYPE,
    instances: 'multi',
    trNameKey: TITLE,
    // EE2 numbers a new config's widgets itself.
    defaultInstances: () => [fresh(0)],
  };
  const config: { type: PropType<MyMarketConfig>; required: true } = {
    type: Object,
    required: true,
  };
  return Object.assign(
    defineComponent({
      name: 'EwMyMarket',
      props: { config },
      setup: (props) => () => h(widget, { config: props.config, host }),
    }),
    { widget: spec },
  );
};
