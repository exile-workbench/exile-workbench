<script setup lang="ts">
// ShortText: a short form of a long value, the whole one on the hover and on its copy button.
import CopyButton from './CopyButton.vue';

const props = defineProps<{ text: string; whole: string; label: string }>();
</script>

<template>
  <span class="inline-flex items-center gap-1">
    <span :title="props.whole">{{ props.text }}</span>
    <CopyButton :text="props.whole" :label="props.label" />
  </span>
</template>
