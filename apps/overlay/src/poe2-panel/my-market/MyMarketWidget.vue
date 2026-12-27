<script setup lang="ts">
// PoE2's My Market widget: the user's listings in EE2's widget frame, in the words, cells and order of the Hub's My market (the contracts' my-market-view), every group one under the other so no click hides a listing. ee2/0003 registers it by this path.
import { fmtClock } from '@exile-workbench/contracts/time-text';
import { noLeagueText } from '@exile-workbench/contracts/header-league';
import {
  askCell,
  cutCell,
  DEFAULT_SORT,
  emptyMarketText,
  groupOf,
  GROUPS,
  marketRows,
  priceCell,
  sortRows,
  verdictCell,
  type Ink,
} from '@exile-workbench/contracts/my-market-view';
import { turnOnText, watchOffLine } from '@exile-workbench/contracts/watch-off';
import { ensurePanelStyle } from '@exile-workbench/price-panel/panel-style';
import { badgeVariants, buttonVariants } from '@exile-workbench/ui/recipes';
import { computed, inject } from 'vue';
import { createClock } from '../../adapters/clock.ts';
import {
  initAdded,
  markMyMarketKnown,
  type MyMarketConfig,
  type MyMarketHost,
} from './my-market-config.ts';
import { RETRY_MS, useMyMarket } from './my-market-feed.ts';

const props = defineProps<{ config: MyMarketConfig; host: MyMarketHost }>();

/** EE2's widget manager, the members used here (written out: its type lives in the vendor tree). */
type Wm = {
  readonly show: (wmId: number) => void;
  readonly hide: (wmId: number) => void;
  readonly active: { readonly value: boolean };
  readonly widgets: { readonly value: readonly object[] };
};
const wm = inject<Wm>('wm');

ensurePanelStyle(globalThis.document);
markMyMarketKnown(wm?.widgets.value ?? []);
if (initAdded(props.config)) {
  wm?.show(props.config.wmId);
}

const isOpen = (): boolean => props.config.wmWants === 'show';
const { state, busy, refresh } = useMyMarket(
  { open: isOpen, seen: () => isOpen() && wm?.active.value !== false },
  { fetch: props.host.fetch, clock: createClock() },
);

// A press during a read would drop that read and start it over.
const press = (): void => {
  if (!busy.value) {
    refresh();
  }
};

const ready = computed(() => (state.value.kind === 'ready' ? state.value : null));
const groups = computed(() => {
  const answer = ready.value;
  if (answer === null) {
    return [];
  }
  const rows = marketRows(answer.answer, answer.items);
  return GROUPS.flatMap(({ key, label }) => {
    const own = rows.filter((r) => key !== 'all' && groupOf(r) === key);
    return own.length === 0
      ? []
      : [
          {
            key,
            label,
            rows: sortRows(own, DEFAULT_SORT.key, DEFAULT_SORT.dir).map((r) => ({
              id: r.row.listingId,
              label: r.label,
              sub: r.sub,
              ask: askCell(r).text,
              price: priceCell(r, answer.nowMs),
              verdict: verdictCell(r),
              cut: cutCell(r),
            })),
          },
        ];
  });
});
/** The one sentence shown in place of the list. */
const note = computed((): string | null => {
  switch (state.value.kind) {
    case 'loading':
      return 'Reading your listings...';
    case 'no-league':
      return noLeagueText('poe2');
    case 'error':
      return state.value.text;
    case 'ready':
      return groups.value.length === 0 ? emptyMarketText('poe2') : null;
  }
});

const GRID = 'grid grid-cols-[minmax(0,1fr)_4.5rem_6rem_8rem_7.5rem] items-center gap-2 px-2';
const INK: Readonly<Record<Exclude<Ink, null>, string>> = {
  pos: 'text-ew-pos',
  neg: 'text-ew-neg',
  warn: 'text-ew-warn',
  dim: 'text-ew-2',
} as const;
const REFRESH = buttonVariants({ variant: 'outline', size: 'text' });
const CLOSE = buttonVariants({ variant: 'ghost', size: 'icon' });
</script>

<template>
  <!-- No Edit button: the widget has nothing to edit. The frame's own Hide, Move and Delete stay. -->
  <component :is="host.frame" :config="config" move-handles="corners" :readonly="true">
    <!-- The panel sheet's @scope skips its root (panel-css.mjs): the layout sits on a child of .ew-ui. -->
    <section class="ew-my-market widget-default-style ew-ui" aria-label="My Market">
      <div v-if="isOpen()" class="flex max-h-[70vh] w-[42rem] flex-col text-ew-fs-1 text-ew-text">
        <header class="flex items-center gap-2 border-b border-ew-border py-1 pr-1 pl-2">
          <h2 class="text-ew-fs-2 font-medium">My Market</h2>
          <span v-if="ready !== null" class="ew-mm-league min-w-0 truncate text-ew-2">{{
            ready.league
          }}</span>
          <span v-if="ready !== null" class="ew-mm-read ml-auto whitespace-nowrap text-ew-2"
            >read at {{ fmtClock(ready.nowMs) }}</span
          >
          <button
            type="button"
            :class="[REFRESH, { 'ml-auto': ready === null }]"
            :aria-disabled="busy"
            @click="press"
          >
            Refresh
          </button>
          <button
            type="button"
            :class="CLOSE"
            title="close"
            aria-label="close"
            @click="wm?.hide(config.wmId)"
          >
            ×
          </button>
        </header>
        <p
          v-if="ready !== null && ready.off.length > 0"
          class="ew-mm-off flex flex-wrap gap-x-3 border-b border-ew-border px-2 py-1 text-ew-warn"
        >
          <span v-for="job in ready.off" :key="job">{{ watchOffLine(job) }}</span>
          <span class="text-ew-2">{{ turnOnText(ready.off) }}, in the Hub.</span>
        </p>
        <p v-if="note !== null" class="ew-mm-note px-2 py-3 text-ew-fs-2" role="status">
          {{ note }}
          <span v-if="state.kind === 'error'" class="block text-ew-fs-1 text-ew-2"
            >It is asked again every {{ RETRY_MS / 1000 }} s while this stays open.</span
          >
        </p>
        <div v-else class="flex min-h-0 flex-col" role="table" aria-label="my listings">
          <div :class="[GRID, 'py-1 pr-[22px] text-ew-2']" role="row">
            <span role="columnheader">Item</span>
            <span role="columnheader" class="text-right">Ask</span>
            <span role="columnheader" class="text-right">Price, band</span>
            <span role="columnheader" class="pl-2">Verdict</span>
            <span role="columnheader" class="text-right">Next cut</span>
          </div>
          <div class="ew-mm-rows min-h-0 overflow-y-scroll">
            <div v-for="group in groups" :key="group.key" role="rowgroup" :aria-label="group.label">
              <div class="ew-mm-group bg-ew-text/5 px-2 py-1 font-medium" role="row">
                <span role="rowheader"
                  >{{ group.label }}
                  <span class="ml-1 font-normal text-ew-2">{{ group.rows.length }}</span></span
                >
              </div>
              <div
                v-for="r in group.rows"
                :key="r.id"
                :class="[GRID, 'ew-mm-row min-h-9 border-b py-0.5 border-ew-border tabular-nums']"
                role="row"
              >
                <span
                  role="cell"
                  class="min-w-0"
                  :title="r.sub === null ? r.label : `${r.label}, ${r.sub}`"
                >
                  <span class="block truncate">{{ r.label }}</span>
                  <span v-if="r.sub !== null" class="block truncate text-ew-2">{{ r.sub }}</span>
                </span>
                <span role="cell" class="text-right whitespace-nowrap">{{ r.ask }}</span>
                <span
                  role="cell"
                  class="text-right whitespace-nowrap"
                  :title="r.price.tip ?? undefined"
                  ><span class="block">{{ r.price.text }}</span
                  ><span v-if="r.price.band !== null" class="block text-ew-2">{{
                    r.price.band
                  }}</span></span
                >
                <span role="cell" class="pl-2" :title="r.verdict.tip">
                  <span
                    v-if="r.verdict.badge !== null && r.verdict.badge !== 'muted'"
                    :class="badgeVariants({ variant: r.verdict.badge })"
                    >{{ r.verdict.text }}</span
                  >
                  <span v-else class="line-clamp-2 text-ew-2">{{ r.verdict.text }}</span>
                </span>
                <span
                  role="cell"
                  :class="[
                    'text-right whitespace-nowrap',
                    r.cut.ink === null ? '' : INK[r.cut.ink],
                  ]"
                  :title="r.cut.tip ?? undefined"
                  ><span v-if="r.cut.lead !== null" class="mr-2">{{ r.cut.lead }}</span
                  >{{ r.cut.text }}</span
                >
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  </component>
</template>
