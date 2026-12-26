// Whether the host's price window is on screen (S6 R38), for the price check of both games: the host hides its window without unmounting it, so the check is drawn only while the window is wanted and its running ask hangs up with it. Exports usePriceWindowOpen.
import { computed, inject, type ComputedRef } from 'vue';

/** The host's window manager, the member read here (`WidgetManager`, written out: its type lives in the vendor tree). */
type Wm = {
  readonly widgets: {
    readonly value: readonly { readonly wmType: string; readonly wmWants: 'show' | 'hide' }[];
  };
};

/** True with no window manager around (a test, a preview). */
export const usePriceWindowOpen = (): ComputedRef<boolean> => {
  const wm = inject<Wm | null>('wm', null);
  return computed(
    () => wm?.widgets.value.find((w) => w.wmType === 'price-check')?.wmWants !== 'hide',
  );
};
