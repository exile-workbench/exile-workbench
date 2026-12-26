<script setup lang="ts">
// The wealth chart (S31 R5): the known totals as a line over time, one hover zone per snapshot labelled with its time and total.
import { computed } from 'vue';
import { fmtDateTime } from '../../shell/time.ts';
import { chaosText, type ChartPoint } from './stash-view.ts';
import { wealthGeometry } from './wealth-geometry.ts';

const props = defineProps<{ points: readonly ChartPoint[] }>();

const BOX = { w: 1000, h: 160 } as const;

const geometry = computed(() => wealthGeometry(props.points, BOX));
const totals = computed(() => props.points.flatMap((p) => (p.chaos === null ? [] : [p.chaos])));
const high = computed(() => chaosText(Math.max(...totals.value)));
const low = computed(() => chaosText(Math.min(...totals.value)));
const dateOf = (point: ChartPoint | undefined): string =>
  point === undefined ? '' : fmtDateTime(point.takenAtMs);
const first = computed(() => dateOf(props.points[0]));
const last = computed(() => dateOf(props.points.at(-1)));
// Each zone spans half the way to both neighbours.
const zones = computed(() => {
  const xs = geometry.value?.xs ?? [];
  return props.points.map((p, i) => {
    const x = xs[i] ?? 0;
    const from = (x + (xs[i - 1] ?? x)) / 2;
    const to = (x + (xs[i + 1] ?? x)) / 2;
    return {
      key: i,
      x: from,
      width: Math.max(to - from, 1),
      title: `${fmtDateTime(p.takenAtMs)}  ${chaosText(p.chaos)}`,
    };
  });
});
</script>

<template>
  <p v-if="geometry === null" class="text-ew-fs-2 text-ew-2">
    the chart starts with the second known total
  </p>
  <figure
    v-else
    class="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-1 text-ew-fs-1 text-ew-2"
  >
    <svg
      role="img"
      :aria-label="`wealth in chaos, ${first} to ${last}`"
      :viewBox="`0 0 ${BOX.w} ${BOX.h}`"
      preserveAspectRatio="none"
      class="h-40 w-full min-w-0 overflow-visible"
    >
      <path
        v-for="run in geometry.runs"
        :key="run"
        :d="run"
        fill="none"
        stroke="var(--w-accent)"
        stroke-width="2"
        stroke-linecap="round"
        vector-effect="non-scaling-stroke"
      />
      <rect
        v-for="zone in zones"
        :key="zone.key"
        :x="zone.x"
        y="0"
        :width="zone.width"
        :height="BOX.h"
        fill="transparent"
      >
        <title>{{ zone.title }}</title>
      </rect>
    </svg>
    <div class="flex flex-col justify-between text-right tabular-nums">
      <span>{{ high }}</span>
      <span>{{ low }}</span>
    </div>
    <figcaption class="flex justify-between tabular-nums">
      <span>{{ first }}</span>
      <span>{{ last }}</span>
    </figcaption>
  </figure>
</template>
