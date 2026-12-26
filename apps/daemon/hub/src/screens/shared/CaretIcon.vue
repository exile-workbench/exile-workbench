<script setup lang="ts">
// CaretIcon: the small arrow of a control: down for an open row, right for a closed one.
const props = defineProps<{ to: 'down' | 'right' }>();

const PATHS = { down: 'M3 4l3 4 3-4z', right: 'M4 3l4 3-4 3z' } as const;
</script>

<template>
  <svg viewBox="0 0 12 12" aria-hidden="true" class="size-3 shrink-0" fill="currentColor">
    <path :d="PATHS[props.to]" />
  </svg>
</template>
