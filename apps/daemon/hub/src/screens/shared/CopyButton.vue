<script setup lang="ts">
// CopyButton: an icon button that writes `text` to the clipboard and shows for a moment that it did, or that it could not.
import { Button } from '@exile-workbench/ui/components/button';
import { onUnmounted, ref } from 'vue';

const props = defineProps<{ text: string; label: string }>();

const SHOWN_MS = 1500;
const ICONS = {
  idle: 'M9 9h11v11H9zM5 15H4V4h11v1',
  copied: 'M5 12.5l4.5 4.5L19 7.5',
  failed: 'M6 6l12 12M18 6L6 18',
} as const;
const SAID = { idle: '', copied: 'copied', failed: 'not copied' } as const;

const state = ref<keyof typeof ICONS>('idle');
const timer = ref<number | undefined>(undefined);

const show = (next: 'copied' | 'failed'): void => {
  state.value = next;
  window.clearTimeout(timer.value);
  timer.value = window.setTimeout(() => {
    state.value = 'idle';
  }, SHOWN_MS);
};
const copy = (): void => {
  window.navigator.clipboard.writeText(props.text).then(
    () => {
      show('copied');
    },
    () => {
      show('failed');
    },
  );
};
onUnmounted(() => {
  window.clearTimeout(timer.value);
});
</script>

<template>
  <span class="inline-flex shrink-0 items-center">
    <Button
      variant="ghost"
      size="icon"
      v-bind="{ ariaLabel: props.label, title: props.label }"
      @click="copy"
    >
      <svg
        viewBox="0 0 24 24"
        aria-hidden="true"
        class="size-4"
        :class="{
          'text-ew-2': state === 'idle',
          'text-ew-pos': state === 'copied',
          'text-ew-neg': state === 'failed',
        }"
        fill="none"
        stroke="currentColor"
        stroke-width="2"
        stroke-linecap="round"
        stroke-linejoin="round"
      >
        <path :d="ICONS[state]" />
      </svg>
    </Button>
    <span role="status" class="sr-only">{{ SAID[state] }}</span>
  </span>
</template>
