<script setup lang="ts">
// RowStops: a table whose `ew-stops` rows are one Tab stop each (useRowStops). A component, so its own update sees every change of its slot.
import { useTemplateRef } from 'vue';
import { useRowStops } from './row-stops.ts';

const { onFocusin, onKeydown } = useRowStops(useTemplateRef<HTMLElement>('root'));
</script>

<template>
  <div ref="root" @focusin="onFocusin" @keydown="onKeydown"><slot /></div>
</template>
