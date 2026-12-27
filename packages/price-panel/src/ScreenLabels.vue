<script setup lang="ts">
// What an Alt+G press draws over the game: a label beside each row of its list, or one box by the cursor. The
// layer takes no mouse: the game keeps it. Places and words come from view/screen.ts, colours from the kit's theme.
import { cn } from '@exile-workbench/ui/recipes';
import { computed, onMounted, onUnmounted, shallowRef } from 'vue';
import type { ScreenPriceEvent } from './screen-event.ts';
import { ensurePanelStyle } from './panel-style.ts';
import {
  boxLines,
  placeBox,
  placeLabels,
  rowLabels,
  summaryOf,
  type ScreenLabel,
  type ScreenUnit,
  type Viewport,
} from './view/screen.ts';

const props = defineProps<{
  shown: Extract<ScreenPriceEvent, { kind: 'show' }>;
  unit: ScreenUnit;
  /** The keys that price a copied item, as the player set them. */
  copyKeys: readonly string[];
}>();

ensurePanelStyle(globalThis.document);

const SOURCE = 'from screen';
const PLATE = 'absolute flex items-center gap-2 overflow-hidden whitespace-nowrap rounded-md px-2';
const PLAIN = 'bg-card text-card-foreground';
// The dearest row stands out by fill, weight and a soft shadow.
const DEAREST = 'bg-ew-accent text-ew-bg shadow-lg';

const measured = (): Viewport => ({
  width: globalThis.innerWidth,
  height: globalThis.innerHeight,
  scale: globalThis.devicePixelRatio,
});
const viewport = shallowRef(measured());
const measure = (): void => {
  viewport.value = measured();
};
onMounted(() => {
  globalThis.addEventListener('resize', measure);
});
onUnmounted(() => {
  globalThis.removeEventListener('resize', measure);
});

const px = (place: Readonly<Record<string, number>>): Record<string, string> =>
  Object.fromEntries(Object.entries(place).map(([name, value]) => [name, `${String(value)}px`]));

const list = computed(() => {
  const { view } = props.shown;
  if (view.kind !== 'answer' || view.answer.kind !== 'list') {
    return null;
  }
  const { answer } = view;
  const { rows, summary, height, fontSize } = placeLabels(
    answer.rows.map(({ box }) => box),
    viewport.value,
  );
  return {
    labels: rowLabels(answer, props.unit).map((label, i) => ({
      label,
      style: px({ ...rows[i], height, fontSize }),
    })),
    summary: { text: summaryOf(answer), style: px({ ...summary, height, fontSize }) },
  };
});

const box = computed(() => {
  const { at, view } = props.shown;
  const lines = boxLines(view, props.unit, props.copyKeys);
  return lines === null ? null : { ...lines, style: px(placeBox(at, viewport.value)) };
});

// A label left of its row reads from the row outwards too, so the prices keep one column beside the list.
const inward = (style: Readonly<Record<string, string>>): string =>
  'right' in style ? 'flex-row-reverse' : '';
const mainClass = ({ kind, mark }: ScreenLabel): string => {
  if (kind === 'waiting' || kind === 'no-item') {
    return 'shrink-0 text-muted-foreground';
  }
  if (kind !== 'priced') {
    return 'shrink-0 text-ew-warn';
  }
  return cn('shrink-0 tabular-nums', mark === null ? 'font-semibold' : 'font-bold');
};
const quiet = ({ mark }: ScreenLabel): string => (mark === null ? 'text-muted-foreground' : '');
</script>

<template>
  <!-- The panel sheet's @scope skips its root (panel-css.mjs): the layer sits on a child of .ew-ui. -->
  <div class="ew-ui">
    <div class="ew-screen pointer-events-none fixed inset-0 z-[1000]">
      <template v-if="list !== null">
        <div
          :class="cn(PLATE, PLAIN, inward(list.summary.style), 'ew-screen-summary')"
          :style="list.summary.style"
        >
          <span class="ew-screen-source shrink-0">{{ SOURCE }}</span>
          <span v-if="list.summary.text !== null" class="truncate text-muted-foreground">{{
            list.summary.text
          }}</span>
        </div>
        <div
          v-for="({ label, style }, i) in list.labels"
          :key="i"
          :class="
            cn(
              PLATE,
              label.mark === null ? PLAIN : DEAREST,
              inward(style),
              // A note with no room beside the whole name wraps under the plate's edge, out of sight.
              'ew-screen-row flex-wrap content-start',
              `ew-${label.kind}`,
            )
          "
          :style="style"
        >
          <div :class="cn('flex h-full min-w-0 max-w-full items-center gap-2', inward(style))">
            <span :class="cn('ew-screen-main', mainClass(label))">{{ label.main }}</span>
            <span v-if="label.mark !== null" class="ew-screen-mark shrink-0">{{ label.mark }}</span>
            <span v-if="label.each !== null" :class="cn('shrink-0 tabular-nums', quiet(label))">{{
              label.each
            }}</span>
            <span :class="cn('ew-screen-name min-w-0 truncate', quiet(label))">{{
              label.name
            }}</span>
          </div>
          <span
            v-for="note in label.notes"
            :key="note"
            :class="cn('ew-screen-note flex h-full items-center', quiet(label))"
            >{{ note }}</span
          >
        </div>
      </template>
      <div
        v-else-if="box !== null"
        :class="
          cn(
            PLAIN,
            'ew-screen-box absolute flex max-w-[26rem] flex-col items-start gap-1 rounded-md p-3 text-ew-fs-2 shadow-lg',
          )
        "
        :style="box.style"
      >
        <span class="ew-screen-source text-ew-fs-1 text-muted-foreground">{{ SOURCE }}</span>
        <span class="ew-screen-main font-semibold">{{ box.main }}</span>
        <span v-for="line in box.rest" :key="line" class="text-muted-foreground">{{ line }}</span>
      </div>
    </div>
  </div>
</template>
