<script setup lang="ts">
// The hover card trigger (S15b R18) on Reka's HoverCardTrigger, as-child so the caller's element is the trigger.
import { HoverCardTrigger } from 'reka-ui';
</script>

<template>
  <HoverCardTrigger as-child>
    <slot />
  </HoverCardTrigger>
</template>
