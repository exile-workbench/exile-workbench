<script setup lang="ts">
// The tooltip surface (S14 HS6) on Reka's TooltipContent: portalled, placed by Reka's popper, closed
// by Escape. Used inside Tooltip (Reka's TooltipRoot) under one TooltipProvider.
import { TooltipContent, TooltipPortal } from 'reka-ui';
import type { HTMLAttributes } from 'vue';
import { cn } from '../../lib/cn.ts';

const props = withDefaults(
  defineProps<{
    side?: 'top' | 'right' | 'bottom' | 'left';
    sideOffset?: number;
    class?: HTMLAttributes['class'];
  }>(),
  { side: 'top', sideOffset: 8, class: undefined },
);
</script>

<template>
  <TooltipPortal>
    <TooltipContent
      :side="props.side"
      :side-offset="props.sideOffset"
      :class="
        cn(
          'max-w-80 rounded-md border border-ew-border bg-ew-panel px-2 py-1 text-ew-fs-1 text-ew-text shadow-md',
          props.class,
        )
      "
    >
      <slot />
    </TooltipContent>
  </TooltipPortal>
</template>
