<script setup lang="ts">
// The popover surface (S14 HS6) on Reka's PopoverContent: portalled, placed by Reka's popper, closed by
// Escape or an outside press. Used inside Popover (Reka's PopoverRoot) with a PopoverTrigger.
import { PopoverContent, PopoverPortal } from 'reka-ui';
import type { HTMLAttributes } from 'vue';
import { cn } from '../../lib/cn.ts';

const props = withDefaults(
  defineProps<{
    side?: 'top' | 'right' | 'bottom' | 'left';
    align?: 'start' | 'center' | 'end';
    sideOffset?: number;
    class?: HTMLAttributes['class'];
  }>(),
  { side: 'bottom', align: 'center', sideOffset: 4, class: undefined },
);
</script>

<template>
  <PopoverPortal>
    <PopoverContent
      :side="props.side"
      :align="props.align"
      :side-offset="props.sideOffset"
      :class="
        cn(
          'w-72 rounded-md border border-ew-border bg-ew-panel p-4 text-ew-text shadow-md',
          props.class,
        )
      "
    >
      <slot />
    </PopoverContent>
  </PopoverPortal>
</template>
