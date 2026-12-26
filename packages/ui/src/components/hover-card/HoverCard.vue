<script setup lang="ts">
// The hover card root (S15b R18) on Reka's HoverCardRoot: opens after a short hover or focus, closes on leave.
import { HoverCardRoot } from 'reka-ui';

const props = withDefaults(defineProps<{ openDelay?: number; closeDelay?: number }>(), {
  openDelay: 300,
  closeDelay: 100,
});
</script>

<template>
  <HoverCardRoot :open-delay="props.openDelay" :close-delay="props.closeDelay">
    <slot />
  </HoverCardRoot>
</template>
