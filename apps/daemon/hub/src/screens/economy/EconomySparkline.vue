<script setup lang="ts">
// The 7-day sparkline (S15c R31): the known span's runs with their area, a zero hairline where the series crosses zero, an empty box with fewer than two known points.
import { computed } from 'vue';
import { sparklineGeometry } from './sparkline-geometry.ts';

const props = defineProps<{ points: readonly (number | null)[]; label: string }>();

const BOX = { w: 96, h: 24 } as const;

const geometry = computed(() => sparklineGeometry(props.points, BOX));
</script>

<template>
  <svg
    role="img"
    :aria-label="props.label"
    :width="BOX.w"
    :height="BOX.h"
    :viewBox="`0 0 ${BOX.w} ${BOX.h}`"
    class="shrink-0 overflow-visible"
  >
    <template v-if="geometry !== null">
      <line
        v-if="geometry.zeroY !== null"
        x1="0"
        :x2="BOX.w"
        :y1="geometry.zeroY"
        :y2="geometry.zeroY"
        stroke="var(--w-border-strong)"
        stroke-width="1"
      />
      <g v-for="run in geometry.runs" :key="run.d">
        <path :d="run.area" fill="var(--w-accent)" fill-opacity="0.15" stroke="none" />
        <path :d="run.d" fill="none" stroke="var(--w-accent)" stroke-width="1.5" />
      </g>
    </template>
  </svg>
</template>
