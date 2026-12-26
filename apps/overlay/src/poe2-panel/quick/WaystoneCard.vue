<script setup lang="ts">
// What a copied waystone does to the player's build (S20 R32): the card under the price of the PoE2 quick widget, asked for apart from the price.
import type { DoorFetch, PanelItem } from '@exile-workbench/price-panel/adapter';
import { computed } from 'vue';
import { createClock } from '../../adapters/clock.ts';
import { useWaystone } from './waystone-ask.ts';
import { viewOf } from './waystone-view.ts';
import WaystoneFigures from './WaystoneFigures.vue';

const props = defineProps<{ item: PanelItem; fetch: DoorFetch }>();

const answered = useWaystone(() => props.item, {
  fetch: async (path, init) => props.fetch(path, init),
  clock: createClock(),
});
const view = computed(() =>
  answered.value === null ? null : viewOf(answered.value.danger, answered.value.atMs),
);

const GRID = 'grid grid-cols-[minmax(0,1fr)_7rem_3.5rem] items-baseline gap-x-2';
</script>

<template>
  <section
    class="ew-waystone flex w-[25rem] flex-col gap-2 rounded-lg border border-border bg-card p-2 text-xs text-card-foreground [overflow-wrap:anywhere]"
    aria-label="What the waystone does to your build"
    aria-live="polite"
  >
    <p v-if="view === null" class="m-0 text-muted-foreground">
      Measuring what it does to your build...
    </p>
    <template v-else>
      <header v-if="view.build !== null" class="flex flex-wrap items-baseline gap-x-2">
        <h2 class="m-0 text-sm font-medium">{{ view.build.name }}</h2>
        <span class="text-muted-foreground">{{ view.build.level }}</span>
        <span
          :class="[
            'ew-ws-age ml-auto',
            view.build.isOld ? 'text-ew-warn' : 'text-muted-foreground',
          ]"
          >{{ view.build.age }}</span
        >
      </header>
      <p v-if="view.note !== null" class="ew-ws-note m-0 text-sm">{{ view.note }}</p>
      <div
        v-if="view.rows.length > 0"
        class="ew-ws-table max-h-[40vh] overflow-y-auto tabular-nums [scrollbar-color:color-mix(in_srgb,currentColor_45%,transparent)_transparent] [scrollbar-width:thin]"
        role="table"
        aria-label="modifiers of the waystone"
      >
        <!-- Inside the scrolled box, so its scrollbar never moves the rows out of these columns. The host's own bar is all but
             invisible: a danger under the fold would go unseen. -->
        <div v-if="view.whole !== null" class="sticky top-0 bg-card" role="rowgroup">
          <div :class="[GRID, 'text-muted-foreground']" role="row">
            <span role="columnheader">Modifier</span>
            <span role="columnheader" class="text-right">Survival</span>
            <span role="columnheader" class="text-right">Damage</span>
          </div>
          <div
            :class="[GRID, 'ew-ws-row border-b border-border pt-0.5 pb-1.5 text-sm font-medium']"
            role="row"
          >
            <span role="cell"
              >Whole map
              <span
                v-if="view.whole.leftOut !== null"
                class="block text-xs font-normal text-muted-foreground"
                >{{ view.whole.leftOut }}</span
              ></span
            >
            <WaystoneFigures :figures="view.whole.figures" />
          </div>
        </div>
        <div role="rowgroup">
          <div v-for="(row, i) in view.rows" :key="i" :class="[GRID, 'ew-ws-row py-1']" role="row">
            <span role="cell"
              ><span class="whitespace-pre-line">{{ row.line }}</span>
              <span v-if="row.figures !== null && row.figures.recovery !== ''" class="block"
                >recovery {{ row.figures.recovery
                }}{{ row.figures.atLeast.recovery ? ' at least' : '' }}</span
              ></span
            >
            <span
              v-if="row.figures === null"
              role="cell"
              aria-colspan="2"
              class="col-span-2 text-right text-ew-warn"
              >not measured</span
            >
            <WaystoneFigures v-else :figures="row.figures" />
          </div>
        </div>
      </div>
      <p
        v-if="view.counts.length > 0"
        class="ew-ws-counts m-0 flex flex-wrap gap-x-3 text-muted-foreground"
      >
        <span v-for="count in view.counts" :key="count">{{ count }}</span>
      </p>
    </template>
  </section>
</template>
