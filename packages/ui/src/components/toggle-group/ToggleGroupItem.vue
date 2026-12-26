<script setup lang="ts">
// One segment (S14 HS6): the picked one is painted with the selected fill and full ink by aria-pressed, never by Reka's
// data-state, which a TooltipTrigger around the segment overwrites with its own. Weak ink inside the picked one rises to text-2.
import { ToggleGroupItem } from 'reka-ui';
import type { HTMLAttributes } from 'vue';
import { cn } from '../../lib/cn.ts';

const props = defineProps<{ value: string; class?: HTMLAttributes['class'] }>();
</script>

<template>
  <ToggleGroupItem
    :value="props.value"
    :class="
      cn(
        'inline-flex h-6 min-w-6 items-center justify-center rounded-sm px-2 text-ew-fs-1 text-ew-2 transition-colors duration-(--w-t-micro) hover:text-ew-text disabled:cursor-not-allowed disabled:text-ew-3 aria-pressed:bg-ew-selected aria-pressed:text-ew-text aria-pressed:[--w-text-3:var(--w-text-2)]',
        props.class,
      )
    "
  >
    <slot />
  </ToggleGroupItem>
</template>
