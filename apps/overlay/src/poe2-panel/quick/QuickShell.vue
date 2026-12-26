<script setup lang="ts">
// The quick price widget both games mount (S6 R32, S21 R30, R31, S24 R6a), over the game's adapter: the quick key's item
// opens it, the price panel's QuickPrice asks the same /ew/price as the price window and draws the compact block, Esc
// closes it (a click away is the host's `hide-on-blur`), and a hidden widget closes the door, so its ask's hop closes.
// S20 R15: the host's frame and surface stay, the title row is on the kit's recipes and the panel sheet, no <style> block.
// The slot stands under the price: a game's own card about the shown item (S20 R32), mounted while the widget is open.
import { buttonVariants, cn } from '@exile-workbench/ui/recipes';
import type { PanelItem, PriceGameAdapter } from '@exile-workbench/price-panel/adapter';
import { ensurePanelStyle } from '@exile-workbench/price-panel/panel-style';
import QuickPrice from '@exile-workbench/price-panel/QuickPrice.vue';
import { computed, inject, onMounted, onUnmounted, shallowRef } from 'vue';
import { itemName } from '../../item-name/item-name.ts';
import { QUICK_TYPE, type QuickHost, type QuickWidgetConfig } from './quick-config.ts';

const props = defineProps<{
  config: QuickWidgetConfig;
  host: QuickHost;
  adapter: PriceGameAdapter;
}>();

/**
 * The host's widget manager, the members the widget uses (`WidgetManager`, written out: the type lives in the vendor
 * tree). APT and EE2 give the same numbers: the window's inner size, and a side panel 986 px wide at 1600 px of height.
 */
type Wm = {
  readonly show: (wmId: number) => void;
  readonly hide: (wmId: number) => void;
  readonly size: { readonly value: { readonly width: number } };
  readonly poePanelWidth: { readonly value: number };
};
const wm = inject<Wm>('wm');

ensurePanelStyle(globalThis.document);

const CLOSE = cn(buttonVariants({ variant: 'ghost', size: 'icon' }), 'ew-quick-close ml-auto');

/** The screen point of the press and the item's name, from the last quick-key event. */
const press = shallowRef<{ readonly x: number; readonly title: string } | null>(null);
/** The last pressed item, a new object per press: the check asks again on each. */
const item = shallowRef<PanelItem | null>(null);

// Every event is a press of the quick key: the same item again asks again (the daemon's cache answers).
const stopItemText = props.host.onItemText((event) => {
  if (event.target !== QUICK_TYPE) {
    return;
  }
  press.value = { x: event.position.x, title: itemName(event.clipboard) ?? '' };
  item.value = { itemText: event.clipboard };
  wm?.show(props.config.wmId);
});

const close = (): void => {
  wm?.hide(props.config.wmId);
  props.host.focusGame();
};

const onKeydown = (e: KeyboardEvent): void => {
  if (e.key === 'Escape' && props.config.wmWants === 'show') {
    close();
  }
};
onMounted(() => {
  globalThis.addEventListener('keydown', onKeydown);
});
onUnmounted(() => {
  globalThis.removeEventListener('keydown', onKeydown);
  stopItemText();
});

// Beside the game's side panel, on the other side of the cursor, as APT Plus's quick widget: a press in the stash
// half puts the left edge on the stash panel's edge, one in the inventory half the right edge on the inventory's.
const anchor = computed(() => {
  if (wm === undefined || press.value === null) {
    return { pos: 'cc', x: 50, y: 50 } as const;
  }
  const width = wm.size.value.width;
  const panel = wm.poePanelWidth.value;
  return press.value.x > globalThis.screenX + width / 2
    ? ({ pos: 'cr', x: ((width - panel) / width) * 100, y: 50 } as const)
    : ({ pos: 'cl', x: (panel / width) * 100, y: 50 } as const);
});
</script>

<template>
  <component
    :is="host.frame"
    :config="{ ...config, anchor }"
    move-handles="none"
    :removable="false"
    :inline-edit="false"
  >
    <!-- The panel sheet's @scope skips its root (panel-css.mjs): the widget's layout sits on a child of .ew-ui. -->
    <div class="ew-quick widget-default-style ew-ui">
      <div class="flex min-w-[22rem] max-w-[26rem] flex-col gap-1 p-2">
        <div
          class="ew-quick-title flex items-center gap-2 border-b border-border px-1 pb-1 text-xs"
        >
          <span class="ew-quick-name min-w-0 truncate text-muted-foreground">{{
            press?.title ?? ''
          }}</span>
          <button :class="CLOSE" title="close (Esc)" aria-label="close (Esc)" @click="close">
            ×
          </button>
        </div>
        <QuickPrice :adapter="adapter" :item="item" :open="config.wmWants === 'show'" />
        <slot v-if="item !== null && config.wmWants === 'show'" :item="item" />
      </div>
    </div>
  </component>
</template>
