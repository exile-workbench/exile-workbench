<script setup lang="ts">
// The picked snapshot's items, or the diff of two (S31 R7): windowed rows, an approximate or missing price marked, pruned items named.
import { Badge } from '@exile-workbench/ui/components/badge';
import { Banner } from '@exile-workbench/ui/components/banner';
import { TableHead } from '@exile-workbench/ui/components/table-head';
import { headGutter, WindowedRows } from '@exile-workbench/ui/components/windowed-rows';
import { computed } from 'vue';
import ReadPending from '../../shell/ReadPending.vue';
import { fmtDateTime } from '../../shell/time.ts';
import StateChip from '../shared/StateChip.vue';
import type { SnapshotDetail } from './snapshots-load.ts';
import { byWorth, diffCells, itemCells, ITEMS_GONE, KEEP_RULE } from './snapshots-view.ts';

const props = defineProps<{ detail: SnapshotDetail }>();

const ROW_PX = 32;
const SHOWN = 14;
const GRID = 'grid grid-cols-[minmax(0,1fr)_4rem_8rem_5rem] gap-6 px-2';
const INK = { pos: 'text-ew-pos', neg: 'text-ew-neg' } as const;

const items = computed(() => (props.detail.kind === 'items' ? byWorth(props.detail.items) : []));
const changes = computed(() => (props.detail.kind === 'diff' ? props.detail.rows : []));
const heightOf = (n: number): number => Math.min(n, SHOWN) * ROW_PX;
</script>

<template>
  <p v-if="props.detail.kind === 'none'" class="text-ew-fs-2 text-ew-2">
    pick one snapshot for its items, two for what changed
  </p>
  <ReadPending v-else-if="props.detail.kind === 'loading'" />
  <Banner v-else-if="props.detail.kind === 'error'" kind="error" :text="props.detail.text" />
  <div
    v-else-if="props.detail.kind === 'pruned'"
    class="flex flex-col gap-2 text-ew-fs-2 text-ew-2"
  >
    <p v-for="s in props.detail.gone" :key="s.id" class="flex gap-3 tabular-nums">
      <span class="text-ew-text">{{ fmtDateTime(s.takenAtMs) }}</span>
      <span>{{ ITEMS_GONE }}</span>
    </p>
    <p>{{ KEEP_RULE }}</p>
  </div>
  <p v-else-if="items.length === 0 && changes.length === 0" class="text-ew-fs-2 text-ew-2">
    {{ props.detail.kind === 'items' ? 'no item in this snapshot' : 'nothing changed' }}
  </p>
  <div v-else class="w-full text-ew-fs-2 tabular-nums">
    <template v-if="props.detail.kind === 'items'">
      <div
        :class="[
          GRID,
          'h-8 items-center border-b border-ew-border text-ew-2',
          headGutter(items.length, ROW_PX, heightOf(items.length)),
        ]"
      >
        <TableHead as="div">Item</TableHead>
        <TableHead as="div" align="right">Stack</TableHead>
        <TableHead as="div" align="right">Unit price</TableHead>
        <TableHead as="div">Match</TableHead>
      </div>
      <WindowedRows :items="items" :row-height="ROW_PX" :height="heightOf(items.length)">
        <template #row="{ item }">
          <div
            v-for="c in [itemCells(item)]"
            :key="c.title"
            :class="[GRID, 'h-full w-full items-center border-b border-ew-border']"
          >
            <span class="min-w-0 truncate" :title="c.title">
              <span class="text-ew-text">{{ c.label }}</span>
              <span v-if="c.sub !== null" class="ml-2 text-ew-2">{{ c.sub }}</span>
            </span>
            <span class="text-right">{{ c.stack }}</span>
            <span class="text-right">{{ c.unit }}</span>
            <span
              ><StateChip :variant="c.match.tone">{{ c.match.text }}</StateChip></span
            >
          </div>
        </template>
      </WindowedRows>
    </template>
    <template v-else>
      <div
        :class="[
          GRID,
          'h-8 items-center border-b border-ew-border text-ew-2',
          headGutter(changes.length, ROW_PX, heightOf(changes.length)),
        ]"
      >
        <TableHead as="div">Item</TableHead>
        <TableHead as="div" align="right">Count</TableHead>
        <TableHead as="div" align="right">Worth</TableHead>
        <TableHead as="div">Match</TableHead>
      </div>
      <WindowedRows :items="changes" :row-height="ROW_PX" :height="heightOf(changes.length)">
        <template #row="{ item: change }">
          <div
            v-for="c in [diffCells(change)]"
            :key="c.title"
            :class="[GRID, 'h-full w-full items-center border-b border-ew-border']"
          >
            <span class="min-w-0 truncate" :title="c.title">
              <span class="text-ew-text">{{ c.label }}</span>
              <span v-if="c.sub !== null" class="ml-2 text-ew-2">{{ c.sub }}</span>
            </span>
            <span class="text-right">{{ c.count }}</span>
            <span :class="['text-right', c.ink === null ? 'text-ew-2' : INK[c.ink]]">{{
              c.chaos
            }}</span>
            <span><Badge v-if="c.approx" variant="warn">approx</Badge></span>
          </div>
        </template>
      </WindowedRows>
    </template>
  </div>
</template>
