<script setup lang="ts">
// The hover card surface (S15b R18) on Reka's HoverCardContent: portalled, placed by Reka's popper, the panel fill.
import { HoverCardContent, HoverCardPortal } from 'reka-ui';
import type { HTMLAttributes } from 'vue';
import { cn } from '../../lib/cn.ts';

const props = withDefaults(
  defineProps<{
    side?: 'top' | 'right' | 'bottom' | 'left';
    sideOffset?: number;
    class?: HTMLAttributes['class'];
  }>(),
  { side: 'right', sideOffset: 8, class: undefined },
);
</script>

<template>
  <HoverCardPortal>
    <HoverCardContent
      :side="props.side"
      :side-offset="props.sideOffset"
      :class="
        cn(
          'w-80 rounded-md border border-ew-border bg-ew-panel p-3 text-ew-fs-2 text-ew-text shadow-md',
          props.class,
        )
      "
    >
      <slot />
    </HoverCardContent>
  </HoverCardPortal>
</template>
