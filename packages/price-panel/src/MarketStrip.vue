<script setup lang="ts">
// The market strip under the price (S21 R26): what sellers ask, how many similar items, what was left out.
import type { StripCell } from './view/strip.ts';

defineProps<{ cells: readonly StripCell[] }>();
</script>

<template>
  <div class="ew-strip flex flex-wrap gap-x-3 gap-y-1 text-xs tabular-nums">
    <span
      v-for="cell in cells"
      :key="cell.cls"
      :class="cell.cls"
      v-bind="cell.title === null ? {} : { title: cell.title }"
    >
      <template v-for="(part, i) in cell.parts" :key="i"
        ><template v-if="i > 0">{{ ' ' }}</template
        ><span :class="part.label ? 'text-muted-foreground' : ''">{{ part.text }}</span></template
      >
    </span>
  </div>
</template>
