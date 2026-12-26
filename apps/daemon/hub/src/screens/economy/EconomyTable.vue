<script setup lang="ts">
// The Economy table (S15c R21, R29): four columns over a windowed body at 32 px rows that fits the window, the header outside its one scroll box, near-end emitted once per loaded length.
import type { EconomyRow, EconomySort } from '@exile-workbench/contracts';
import { LINES_VARY_TIP } from '@exile-workbench/contracts/lines-vary';
import { Badge } from '@exile-workbench/ui/components/badge';
import { TableHead } from '@exile-workbench/ui/components/table-head';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@exile-workbench/ui/components/tooltip';
import { headGutter, WindowedRows } from '@exile-workbench/ui/components/windowed-rows';
import { ref, useTemplateRef, watch } from 'vue';
import { useBoxHeight } from '../shared/box-height.ts';
import {
  capPct,
  categoryHue,
  categoryLabel,
  formatPct,
  pctTone,
  priceText,
  THIN_TIP,
  type Poe2Unit,
} from './economy-format.ts';
import { rowKey } from './economy-view.ts';
import EconomySparkline from './EconomySparkline.vue';

const props = defineProps<{
  rows: readonly EconomyRow[];
  sortKey: EconomySort;
  sortDir: 'asc' | 'desc';
  unit: Poe2Unit;
  unitChaos: number;
  /** A read failed: once it is over, the next page is asked for again. */
  stalled?: boolean;
}>();
const emit = defineEmits<{ sort: [key: EconomySort]; nearEnd: [] }>();

const ROW_PX = 32;
// The kit's default overscan, rows beyond the box on each side.
const OVERSCAN = 8;

const COLUMNS: readonly { readonly key: EconomySort; readonly title: string }[] = [
  { key: 'name', title: 'Name' },
  { key: 'category', title: 'Category' },
  { key: 'chaos', title: 'Price' },
  { key: 'last7', title: '7 days' },
] as const;

const GRID = 'grid grid-cols-[minmax(11rem,3fr)_minmax(10rem,1fr)_7rem_11rem] gap-2';

const TONE_INK = { pos: 'text-ew-pos', danger: 'text-ew-neg', muted: 'text-ew-2' } as const;

const height = useBoxHeight(useTemplateRef<HTMLElement>('body'), () => props.rows.length * ROW_PX);

// R21: one emit per loaded length; a longer list, or the end of a failure, arms it again.
const emittedFor = ref(-1);
watch(
  () => [props.rows.length, props.stalled],
  () => {
    emittedFor.value = -1;
  },
);
const onScroll = (event: Event): void => {
  if (!(event.target instanceof HTMLElement)) {
    return;
  }
  const last = Math.ceil((event.target.scrollTop + height.value) / ROW_PX) + OVERSCAN;
  if (last >= props.rows.length && emittedFor.value !== props.rows.length) {
    emittedFor.value = props.rows.length;
    emit('nearEnd');
  }
};
</script>

<template>
  <TooltipProvider>
    <div role="table" aria-label="economy lines" class="w-full text-ew-fs-2">
      <div
        role="row"
        :class="[
          GRID,
          'h-8 items-center border-b border-ew-border px-3 text-ew-2',
          headGutter(props.rows.length, ROW_PX, height),
        ]"
      >
        <TableHead
          v-for="col in COLUMNS"
          :key="col.key"
          as="div"
          :align="col.key === 'name' || col.key === 'category' ? 'left' : 'right'"
          :sort="col.key === props.sortKey ? props.sortDir : 'none'"
          @sort="emit('sort', col.key)"
          >{{ col.title }}</TableHead
        >
      </div>
      <div v-if="props.rows.length === 0" class="flex items-center gap-3 px-3 py-3 text-ew-2">
        <slot name="empty">no lines match this filter</slot>
      </div>
      <div
        v-show="props.rows.length > 0"
        ref="body"
        class="economy-body"
        @scroll.capture="onScroll"
      >
        <WindowedRows :items="props.rows" :row-height="ROW_PX" :height="height">
          <template #row="{ item }">
            <div
              :key="rowKey(item)"
              role="row"
              :class="[GRID, 'economy-row h-8 w-full items-center border-b border-ew-border px-3']"
            >
              <div role="cell" class="flex min-w-0 items-center gap-2">
                <Tooltip>
                  <TooltipTrigger as-child>
                    <span tabindex="0" class="min-w-0 flex-1 truncate">
                      <span class="text-ew-text">{{ item.name }}</span>
                      <span v-if="item.variant !== null" class="ml-2 text-ew-2">{{
                        item.variant
                      }}</span>
                    </span>
                  </TooltipTrigger>
                  <TooltipContent>{{
                    item.variant === null ? item.name : `${item.name} ${item.variant}`
                  }}</TooltipContent>
                </Tooltip>
                <Tooltip v-if="item.thin">
                  <TooltipTrigger as-child>
                    <span tabindex="0"><Badge variant="warn">thin</Badge></span>
                  </TooltipTrigger>
                  <TooltipContent>{{ THIN_TIP }}</TooltipContent>
                </Tooltip>
              </div>
              <div role="cell" class="flex min-w-0 items-center gap-2">
                <span
                  class="size-2 shrink-0 rounded-full"
                  :style="{ backgroundColor: categoryHue(item.category) }"
                ></span>
                <span class="truncate">{{ categoryLabel(item.category) }}</span>
              </div>
              <div role="cell" class="text-right whitespace-nowrap tabular-nums text-ew-text">
                <Tooltip v-if="item.linesVary === true">
                  <TooltipTrigger as-child>
                    <span tabindex="0"
                      >about {{ priceText(item.chaos, props.unitChaos, props.unit) }}</span
                    >
                  </TooltipTrigger>
                  <TooltipContent>{{ LINES_VARY_TIP }}</TooltipContent>
                </Tooltip>
                <template v-else>{{ priceText(item.chaos, props.unitChaos, props.unit) }}</template>
              </div>
              <div role="cell" class="flex items-center justify-end gap-2">
                <EconomySparkline :points="item.series" :label="`${item.name} 7 days`" />
                <Tooltip v-if="capPct(item.last7Pct) !== null">
                  <TooltipTrigger as-child>
                    <span
                      tabindex="0"
                      class="w-20 text-right tabular-nums"
                      :class="TONE_INK[pctTone(item.last7Pct)]"
                      >{{ formatPct(item.last7Pct) }}</span
                    >
                  </TooltipTrigger>
                  <TooltipContent>{{ capPct(item.last7Pct) }}</TooltipContent>
                </Tooltip>
                <span
                  v-else
                  class="w-20 text-right tabular-nums"
                  :class="TONE_INK[pctTone(item.last7Pct)]"
                  >{{ formatPct(item.last7Pct) }}</span
                >
              </div>
            </div>
          </template>
        </WindowedRows>
      </div>
    </div>
  </TooltipProvider>
</template>
