<script setup lang="ts">
// The two number cells of a waystone card's row (S20 R32): the hits lost with their mark in words, and the damage lost. Under a figure that is a lower bound stands that it is one.
import { badgeVariants } from '@exile-workbench/ui/recipes';
import type { Figures } from './waystone-view.ts';

defineProps<{ figures: Figures }>();

const BADGE = {
  deadly: badgeVariants({ variant: 'danger' }),
  painful: badgeVariants({ variant: 'warn' }),
} as const;
const INK = { deadly: 'text-ew-neg', painful: 'text-ew-warn' } as const;
</script>

<template>
  <span role="cell" class="flex items-baseline justify-end gap-1.5 whitespace-nowrap">
    <span v-if="figures.mark !== null" :class="BADGE[figures.mark]">{{ figures.mark }}</span
    >{{ ' ' }}
    <!-- As wide as `at least`, which keeps the marks of all rows on one edge. -->
    <span :class="['min-w-[2.75rem] text-right', figures.mark === null ? '' : INK[figures.mark]]"
      >{{ figures.hits }}
      <span v-if="figures.atLeast.hits" class="block text-xs font-normal text-muted-foreground"
        >at least</span
      ></span
    >
  </span>
  <span role="cell" class="text-right"
    >{{ figures.damage }}
    <span v-if="figures.atLeast.damage" class="block text-xs font-normal text-muted-foreground"
      >at least</span
    ></span
  >
</template>
