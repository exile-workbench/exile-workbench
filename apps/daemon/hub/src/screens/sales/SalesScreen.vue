<script setup lang="ts">
// The Sales screen (S15b R19-R21, R23, R25): binds the loader's state and the view's cells, read once at mount, polled every 60 s, re-read on a bus resync.
import type { HubGame } from '@exile-workbench/contracts';
import { Badge } from '@exile-workbench/ui/components/badge';
import { Panel } from '@exile-workbench/ui/components/panel';
import { TableHead } from '@exile-workbench/ui/components/table-head';
import { ToggleGroup, ToggleGroupItem } from '@exile-workbench/ui/components/toggle-group';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@exile-workbench/ui/components/tooltip';
import { headGutter, WindowedRows } from '@exile-workbench/ui/components/windowed-rows';
import { computed, onMounted, onUnmounted, shallowRef, useTemplateRef, watch } from 'vue';
import NoLeague from '../shared/NoLeague.vue';
import { readErrorText } from '../../shell/api.ts';
import { useResync } from '../../shell/bus.ts';
import { useHubDeps } from '../../shell/deps.ts';
import { usePoll } from '../../shell/poll.ts';
import ReadFailed from '../../shell/ReadFailed.vue';
import ReadPending from '../../shell/ReadPending.vue';
import { oneOf, useQueryState } from '../../shell/query-state.ts';
import { useBoxHeight } from '../shared/box-height.ts';
import { countText } from '../shared/text.ts';
import WatchOff from '../shared/WatchOff.vue';
import { createSalesLoader, type SalesLoader, type SalesState } from './sales-load.ts';
import {
  inWindow,
  SALES_COLUMNS,
  saleRows,
  salesKpiAll,
  salesKpis,
  WINDOWS,
  type SalesKpi,
} from './sales-view.ts';

const props = defineProps<{ game: HubGame; query: Readonly<Record<string, string>> }>();

const POLL_MS = 60_000;
const ROW_PX = 40;
const DEFAULT_WINDOW = '30 d';
const GRID = 'grid grid-cols-[minmax(14rem,3fr)_repeat(4,minmax(6rem,1fr))] gap-3 px-2';
const isNumeric = (col: string): boolean =>
  col === 'Sold for' || col === 'Ask then' || col === 'When';

const deps = useHubDeps();
const state = shallowRef<SalesState>({ kind: 'loading' });
// From a pressed Retry to the answer it brings.
const retrying = shallowRef(false);
// One loader per game (S31 R4): a disposed one paints nothing, so no row of one game shows under the other.
const loaderOf = (game: HubGame): SalesLoader => {
  const made = createSalesLoader({
    read: deps.read,
    readErrorText,
    // eslint-disable-next-line no-restricted-properties -- the window and age "now" (R20); HUB_DEPS has no clock (D-S15a-X1)
    nowMs: () => Date.now(),
    game,
  });
  made.onChange(() => {
    state.value = made.state();
    retrying.value = false;
  });
  return made;
};
const loader = shallowRef(loaderOf(props.game));

const windowLabel = useQueryState<string>(
  'window',
  DEFAULT_WINDOW,
  oneOf(WINDOWS.map((w) => w.label)),
);
const applyWindow = (label: string): void => {
  const picked = WINDOWS.find((w) => w.label === label);
  if (picked !== undefined) {
    loader.value.setWindow(picked.ms);
  }
};
watch(windowLabel, applyWindow);
watch(
  () => props.game,
  (game) => {
    loader.value.dispose();
    state.value = { kind: 'loading' };
    loader.value = loaderOf(game);
    // With no league held this is the full read, at the picked window.
    applyWindow(windowLabel.value);
  },
);

onMounted(() => {
  if (windowLabel.value === DEFAULT_WINDOW) {
    loader.value.start();
  } else {
    // With no league held this is the full read, at the address's window.
    applyWindow(windowLabel.value);
  }
});
usePoll(() => {
  loader.value.poll();
}, POLL_MS);
useResync(() => {
  loader.value.resync();
});
onUnmounted(() => {
  loader.value.dispose();
});

const retry = (): void => {
  retrying.value = true;
  loader.value.resync();
};

const ready = computed(() => (state.value.kind === 'ready' ? state.value : null));
const nowMs = computed(() => ready.value?.nowMs ?? 0);
const inView = computed(() => {
  const r = ready.value;
  return r === null ? [] : r.rows.filter((row) => inWindow(row.soldAt, r.windowMs, r.nowMs));
});
const cells = computed(() => saleRows(inView.value, nowMs.value));
const totals = computed(() => salesKpis(props.game, ready.value?.rows ?? [], nowMs.value));
const kpis = computed((): readonly { readonly label: string; readonly total: SalesKpi }[] => [
  { label: '24 h', total: totals.value.h24 },
  { label: '7 d', total: totals.value.d7 },
  { label: '30 d', total: totals.value.d30 },
  // A fourth cell totals every held sale once the All read is in (the three fixed cells stay): never the rows of the window before.
  ...(ready.value?.windowMs === null
    ? [{ label: 'All', total: salesKpiAll(props.game, ready.value.rows) }]
    : []),
]);
// Every sale held is in one of the cells, so with none the ledger's one sentence says it all.
const anySale = computed(() => (ready.value?.rows.length ?? 0) > 0);
// Of the window the rows are for: the picked one may still be under way.
const noneText = computed(() => WINDOWS.find((w) => w.ms === ready.value?.windowMs)?.none ?? '');
const salesText = (n: number): string => `${countText(n)} ${n === 1 ? 'sale' : 'sales'}`;
// The list's scroll box: the head over it reserves the same scrollbar.
const bodyPx = useBoxHeight(
  useTemplateRef<HTMLElement>('ledger'),
  () => cells.value.length * ROW_PX,
);
</script>

<template>
  <TooltipProvider>
    <div class="flex w-full flex-col gap-4">
      <WatchOff v-if="ready !== null" :jobs="ready.off" :game="props.game" />
      <Panel v-if="anySale" title="Sales" class="w-full">
        <template v-if="ready?.capped === true" #actions>
          <Badge variant="warn">first 10,000 sales</Badge>
        </template>
        <div :class="['grid gap-4', kpis.length === 4 ? 'grid-cols-4' : 'grid-cols-3']">
          <div
            v-for="kpi in kpis"
            :key="kpi.label"
            role="group"
            :aria-label="kpi.label"
            class="flex flex-col gap-1 rounded-md border border-ew-border px-3 py-2"
          >
            <span class="flex items-baseline justify-between gap-2 text-ew-2">
              <span class="text-ew-fs-1">{{ kpi.label }}</span>
              <span class="tabular-nums text-ew-fs-2">{{ salesText(kpi.total.count) }}</span>
            </span>
            <div v-if="kpi.total.count > 0" class="flex flex-wrap items-baseline gap-x-2">
              <span
                v-if="kpi.total.divine !== null"
                class="whitespace-nowrap tabular-nums text-ew-fs-4 text-ew-text"
                >{{ kpi.total.divine }}</span
              >
              <span class="whitespace-nowrap tabular-nums text-ew-fs-2 text-ew-2">{{
                kpi.total.second
              }}</span>
              <Badge v-if="kpi.total.noDivineRate" variant="muted">no divine rate</Badge>
              <span v-if="kpi.total.unpriced > 0" class="text-ew-fs-1 text-ew-2"
                >{{ countText(kpi.total.unpriced) }} not in the total: no exchange rate was
                stored</span
              >
            </div>
          </div>
        </div>
      </Panel>
      <ReadFailed
        v-if="state.kind === 'error'"
        :reason="state.text"
        :busy="retrying"
        @retry="retry"
      />
      <Panel v-else title="Ledger" class="w-full">
        <template #actions>
          <ToggleGroup v-model="windowLabel" v-bind="{ ariaLabel: 'window' }">
            <ToggleGroupItem v-for="w in WINDOWS" :key="w.label" :value="w.label">{{
              w.label
            }}</ToggleGroupItem>
          </ToggleGroup>
        </template>
        <NoLeague v-if="state.kind === 'no-league'" :game="props.game" />
        <ReadPending v-else-if="state.kind === 'loading'" />
        <p v-else-if="cells.length === 0" class="text-ew-fs-2 text-ew-2">{{ noneText }}</p>
        <div v-else class="w-full text-ew-fs-2">
          <div
            :class="[
              GRID,
              'h-8 items-center border-b border-ew-border text-ew-2',
              headGutter(cells.length, ROW_PX, bodyPx),
            ]"
          >
            <TableHead
              v-for="col in SALES_COLUMNS"
              :key="col"
              as="div"
              :align="isNumeric(col) ? 'right' : 'left'"
              >{{ col }}</TableHead
            >
          </div>
          <div ref="ledger">
            <WindowedRows :items="cells" :row-height="ROW_PX" :height="bodyPx">
              <template #row="{ item: c }">
                <div :class="[GRID, 'h-full w-full items-center border-b border-ew-border']">
                  <span
                    class="min-w-0 truncate"
                    :title="props.game === 'poe1' ? `${c.label} ${c.sub ?? ''}`.trim() : undefined"
                  >
                    <span class="text-ew-text">{{ c.label }}</span>
                    <span v-if="c.sub !== null" class="ml-2 text-ew-2">{{ c.sub }}</span>
                  </span>
                  <span class="text-right tabular-nums">{{ c.soldText }}</span>
                  <span class="text-right tabular-nums text-ew-2">{{ c.askText }}</span>
                  <span>
                    <Tooltip>
                      <TooltipTrigger as-child>
                        <span tabindex="0" class="text-ew-2">{{ c.link }}</span>
                      </TooltipTrigger>
                      <TooltipContent>{{ c.linkTip }}</TooltipContent>
                    </Tooltip>
                  </span>
                  <Tooltip>
                    <TooltipTrigger as-child>
                      <span tabindex="0" class="text-right tabular-nums text-ew-2">{{
                        c.whenText
                      }}</span>
                    </TooltipTrigger>
                    <TooltipContent>{{ c.whenTip }}</TooltipContent>
                  </Tooltip>
                </div>
              </template>
            </WindowedRows>
          </div>
        </div>
      </Panel>
    </div>
  </TooltipProvider>
</template>
