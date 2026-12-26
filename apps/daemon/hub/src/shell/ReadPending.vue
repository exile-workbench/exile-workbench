<script setup lang="ts">
// ReadPending (S14 HS5): what a screen shows while its first read is under way. It paints nothing for 300 ms, so a quick read never flickers: show it with v-if for as long as the read is pending.
import { onMounted, onUnmounted, ref } from 'vue';

const SHOW_AFTER_MS = 300;

const shown = ref(false);
const timer = ref<number | undefined>(undefined);
onMounted(() => {
  timer.value = window.setTimeout(() => {
    shown.value = true;
  }, SHOW_AFTER_MS);
});
onUnmounted(() => {
  window.clearTimeout(timer.value);
});
</script>

<template>
  <p v-if="shown" role="status" class="flex items-center gap-2 text-ew-fs-2 text-ew-2">
    <svg aria-hidden="true" viewBox="0 0 16 16" class="size-4 fill-none motion-safe:animate-spin">
      <circle cx="8" cy="8" r="6" stroke-width="2" class="stroke-ew-border-strong" />
      <path d="M8 2a6 6 0 0 1 6 6" stroke-width="2" stroke-linecap="round" class="stroke-ew-2" />
    </svg>
    Loading
  </p>
</template>
