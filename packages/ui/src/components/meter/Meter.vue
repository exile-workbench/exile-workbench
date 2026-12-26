<script setup lang="ts">
// Meter (S15a R28): one full-width track, a bar of pct percent clamped to 0..100, coloured by its tone or the neutral bar.
import { computed } from 'vue';
import { cn } from '../../lib/cn.ts';

const props = defineProps<{ pct: number; tone: 'warn' | 'danger' | null }>();

const BAR = { warn: 'bg-ew-warn', danger: 'bg-ew-neg', neutral: 'bg-ew-2' } as const;

const value = computed(() => Math.min(100, Math.max(0, props.pct)));
const bar = computed(() => BAR[props.tone ?? 'neutral']);
</script>

<template>
  <div
    role="meter"
    :aria-valuenow="value"
    aria-valuemin="0"
    aria-valuemax="100"
    class="h-1.5 w-full min-w-0 overflow-hidden rounded-full bg-ew-control"
  >
    <div :class="cn('h-full rounded-full', bar)" :style="{ width: `${value}%` }" />
  </div>
</template>
