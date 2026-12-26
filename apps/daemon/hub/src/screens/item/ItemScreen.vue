<script setup lang="ts">
// The Item screen (S15c R18): the page is not built yet, so it paints the note and reads nothing.
import type { HubGame } from '@exile-workbench/contracts';

defineProps<{ game: HubGame; query: Readonly<Record<string, string>> }>();
</script>

<template>
  <p>Item is not built yet</p>
</template>
